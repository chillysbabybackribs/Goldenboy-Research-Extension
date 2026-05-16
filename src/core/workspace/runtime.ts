import { joinWorkspacePath, normalizeWorkspacePath } from "./path";
import type {
  WorkspaceEntry,
  WorkspaceStatus,
  WorkspaceToolCall,
  WorkspaceToolEvidence,
  WorkspaceToolPlan,
  WorkspaceToolName,
  WorkspaceRuntimeState,
  WorkspaceArtifact
} from "./types";
import { WORKSPACE_TOOL_PLAN_VERSION, workspaceToolNames } from "./types";

const WORKSPACE_DB_NAME = "knowledge-sidebar-workspace";
const WORKSPACE_DB_STORE = "workspace";
const WORKSPACE_HANDLE_KEY = "root-handle";
const WORKSPACE_LAST_ARTIFACT_KEY = "last-artifact";

type StoredWorkspaceRecord = {
  handle?: FileSystemDirectoryHandle;
  lastArtifact?: WorkspaceArtifact;
};

type FileSystemHandlePermissionDescriptor = {
  mode?: "read" | "readwrite";
};

type PermissionedDirectoryHandle = FileSystemDirectoryHandle & {
  entries?: () => AsyncIterableIterator<[string, FileSystemHandle]>;
  queryPermission?: (descriptor?: FileSystemHandlePermissionDescriptor) => Promise<PermissionState>;
  requestPermission?: (descriptor?: FileSystemHandlePermissionDescriptor) => Promise<PermissionState>;
};

type DirectoryPickerGlobal = typeof globalThis & {
  showDirectoryPicker?: (options?: { mode?: "read" | "readwrite" }) => Promise<FileSystemDirectoryHandle>;
};

export class WorkspaceRuntime {
  private rootHandle?: FileSystemDirectoryHandle;
  private lastArtifact?: WorkspaceArtifact;

  constructor(rootHandle?: FileSystemDirectoryHandle) {
    this.rootHandle = rootHandle;
  }

  connect(rootHandle: FileSystemDirectoryHandle): WorkspaceStatus {
    this.rootHandle = rootHandle;
    return this.status();
  }

  disconnect(): WorkspaceStatus {
    this.rootHandle = undefined;
    this.lastArtifact = undefined;
    return this.status();
  }

  status(): WorkspaceStatus {
    if (!this.rootHandle) {
      return { connected: false };
    }

    return {
      connected: true,
      rootName: this.rootHandle.name,
      permission: "unknown"
    };
  }

  getState(): WorkspaceRuntimeState {
    return {
      status: this.status(),
      lastArtifact: this.lastArtifact
    };
  }

  getRootHandle(): FileSystemDirectoryHandle | undefined {
    return this.rootHandle;
  }

  setLastArtifact(artifact: WorkspaceArtifact | undefined): void {
    this.lastArtifact = artifact;
  }

  async executePlan(plan: WorkspaceToolPlan): Promise<WorkspaceToolEvidence[]> {
    if (!isWorkspaceToolPlan(plan)) {
      throw new Error("Invalid workspace tool plan.");
    }

    const evidence: WorkspaceToolEvidence[] = [];
    for (const call of plan.calls) {
      evidence.push(await this.execute(call).catch((error) => buildFailureEvidence(call, error)));
    }
    return evidence;
  }

  async execute(call: WorkspaceToolCall): Promise<WorkspaceToolEvidence> {
    if (!isWorkspaceToolCall(call)) {
      throw new Error("Invalid workspace tool call.");
    }

    if (call.name === "workspace_status") {
      const status = this.status();
      return {
        callId: call.id,
        toolName: call.name,
        ok: true,
        summary: status.connected ? `Workspace connected: ${status.rootName ?? "selected folder"}.` : "No workspace connected.",
        rootName: status.rootName
      };
    }

    const root = this.requireRoot();
    await ensureReadWritePermission(root);

    switch (call.name) {
      case "workspace_list":
        return this.list(call, root);
      case "workspace_read_file":
        return this.readFile(call, root);
      case "workspace_write_file":
        return this.writeFile(call, root, call.input.overwrite === true);
      case "workspace_append_file":
        return this.appendFile(call, root);
      case "workspace_create_folder":
        return this.createFolder(call, root);
      case "workspace_update_file":
        return this.writeFile(call, root, true);
    }
  }

  private requireRoot(): FileSystemDirectoryHandle {
    if (!this.rootHandle) {
      throw new Error("No workspace folder is connected.");
    }
    return this.rootHandle;
  }

  private async list(call: Extract<WorkspaceToolCall, { name: "workspace_list" }>, root: FileSystemDirectoryHandle) {
    const normalized = normalizeWorkspacePath(call.input.path ?? "", { allowRoot: true });
    const directory = await getDirectoryAtPath(root, normalized.segments, false);
    const entries: WorkspaceEntry[] = [];

    const entriesIterator = (directory as PermissionedDirectoryHandle).entries;
    if (typeof entriesIterator !== "function") {
      throw new Error("Workspace listing is not available in this browser context.");
    }

    for await (const [name, handle] of entriesIterator.call(directory)) {
      entries.push({
        name,
        path: joinWorkspacePath(normalized.path, name),
        kind: handle.kind
      });
    }

    entries.sort((left, right) => left.kind.localeCompare(right.kind) || left.name.localeCompare(right.name));

    return {
      callId: call.id,
      toolName: call.name,
      ok: true,
      summary: `Listed ${entries.length} workspace item${entries.length === 1 ? "" : "s"}.`,
      path: normalized.path,
      entries
    } satisfies WorkspaceToolEvidence;
  }

  private async readFile(call: Extract<WorkspaceToolCall, { name: "workspace_read_file" }>, root: FileSystemDirectoryHandle) {
    const normalized = normalizeWorkspacePath(call.input.path);
    const fileHandle = await getFileAtPath(root, normalized.segments, false);
    const file = await fileHandle.getFile();
    const content = await file.text();

    return {
      callId: call.id,
      toolName: call.name,
      ok: true,
      summary: `Read ${normalized.path}.`,
      path: normalized.path,
      content,
      bytes: file.size
    } satisfies WorkspaceToolEvidence;
  }

  private async writeFile(
    call: Extract<WorkspaceToolCall, { name: "workspace_write_file" | "workspace_update_file" }>,
    root: FileSystemDirectoryHandle,
    overwrite: boolean
  ) {
    const normalized = normalizeWorkspacePath(call.input.path);
    if (!overwrite && await fileExists(root, normalized.segments)) {
      throw new Error(`Workspace file already exists: ${normalized.path}`);
    }

    const fileHandle = await getFileAtPath(root, normalized.segments, true);
    const writable = await fileHandle.createWritable();
    await writable.write(call.input.content);
    await writable.close();

    return {
      callId: call.id,
      toolName: call.name,
      ok: true,
      summary: `${overwrite ? "Updated" : "Wrote"} ${normalized.path}.`,
      path: normalized.path,
      bytes: new Blob([call.input.content]).size
    } satisfies WorkspaceToolEvidence;
  }

  private async appendFile(call: Extract<WorkspaceToolCall, { name: "workspace_append_file" }>, root: FileSystemDirectoryHandle) {
    const normalized = normalizeWorkspacePath(call.input.path);
    const fileHandle = await getFileAtPath(root, normalized.segments, true);
    const current = await fileHandle.getFile().then((file) => file.text()).catch(() => "");
    const writable = await fileHandle.createWritable();
    const next = `${current}${call.input.content}`;
    await writable.write(next);
    await writable.close();

    return {
      callId: call.id,
      toolName: call.name,
      ok: true,
      summary: `Appended to ${normalized.path}.`,
      path: normalized.path,
      bytes: new Blob([call.input.content]).size
    } satisfies WorkspaceToolEvidence;
  }

  private async createFolder(call: Extract<WorkspaceToolCall, { name: "workspace_create_folder" }>, root: FileSystemDirectoryHandle) {
    const normalized = normalizeWorkspacePath(call.input.path);
    await getDirectoryAtPath(root, normalized.segments, true);

    return {
      callId: call.id,
      toolName: call.name,
      ok: true,
      summary: `Created folder ${normalized.path}.`,
      path: normalized.path
    } satisfies WorkspaceToolEvidence;
  }

  async writeBinaryFile(path: string, blob: Blob, options: { overwrite?: boolean } = {}): Promise<WorkspaceToolEvidence> {
    const root = this.requireRoot();
    await ensureReadWritePermission(root);
    const normalized = normalizeWorkspacePath(path);
    if (!options.overwrite && await fileExists(root, normalized.segments)) {
      throw new Error(`Workspace file already exists: ${normalized.path}`);
    }

    const fileHandle = await getFileAtPath(root, normalized.segments, true);
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();

    return {
      callId: "write-binary-file",
      toolName: "workspace_write_file",
      ok: true,
      summary: `Wrote ${normalized.path}.`,
      path: normalized.path,
      bytes: blob.size
    };
  }
}

export async function saveWorkspaceRuntimeState(runtime: WorkspaceRuntime): Promise<void> {
  const state = runtime.getState();
  const record: StoredWorkspaceRecord = {};
  const handle = runtime.getRootHandle();
  if (handle) {
    record.handle = handle;
  }
  if (state.lastArtifact) {
    record.lastArtifact = state.lastArtifact;
  }

  await writeWorkspaceStore(WORKSPACE_HANDLE_KEY, record);
}

export async function loadWorkspaceRuntime(): Promise<WorkspaceRuntime> {
  const record = await readWorkspaceStore<StoredWorkspaceRecord>(WORKSPACE_HANDLE_KEY).catch(() => undefined);
  const runtime = new WorkspaceRuntime(record?.handle);
  runtime.setLastArtifact(record?.lastArtifact);
  return runtime;
}

export async function clearWorkspaceRuntimeState(): Promise<void> {
  await deleteWorkspaceStore(WORKSPACE_HANDLE_KEY);
  await deleteWorkspaceStore(WORKSPACE_LAST_ARTIFACT_KEY);
}

export async function selectWorkspaceFolder(): Promise<FileSystemDirectoryHandle> {
  const picker = (globalThis as DirectoryPickerGlobal).showDirectoryPicker;
  if (typeof picker !== "function") {
    throw new Error("Folder selection is not available in this browser context.");
  }

  const handle = await picker({ mode: "readwrite" });
  await ensureReadWritePermission(handle);
  return handle;
}

export async function ensureReadWritePermission(handle: FileSystemDirectoryHandle): Promise<void> {
  const descriptor = { mode: "readwrite" } as FileSystemHandlePermissionDescriptor;
  const permissionedHandle = handle as PermissionedDirectoryHandle;
  const query = typeof permissionedHandle.queryPermission === "function" ? await permissionedHandle.queryPermission(descriptor) : "granted";
  if (query === "granted") {
    return;
  }

  const requested = typeof permissionedHandle.requestPermission === "function" ? await permissionedHandle.requestPermission(descriptor) : "denied";
  if (requested !== "granted") {
    throw new Error("Read/write permission was not granted for the selected workspace folder.");
  }
}

async function getDirectoryAtPath(
  root: FileSystemDirectoryHandle,
  segments: string[],
  create: boolean
): Promise<FileSystemDirectoryHandle> {
  let current = root;
  for (const segment of segments) {
    current = await current.getDirectoryHandle(segment, { create });
  }
  return current;
}

async function getFileAtPath(
  root: FileSystemDirectoryHandle,
  segments: string[],
  create: boolean
): Promise<FileSystemFileHandle> {
  const fileName = segments.at(-1);
  if (!fileName) {
    throw new Error("Workspace file path is required.");
  }

  const directory = await getDirectoryAtPath(root, segments.slice(0, -1), create);
  return directory.getFileHandle(fileName, { create });
}

async function fileExists(root: FileSystemDirectoryHandle, segments: string[]): Promise<boolean> {
  try {
    await getFileAtPath(root, segments, false);
    return true;
  } catch {
    return false;
  }
}

function isWorkspaceToolPlan(plan: unknown): plan is WorkspaceToolPlan {
  if (!plan || typeof plan !== "object") {
    return false;
  }
  const candidate = plan as WorkspaceToolPlan;
  return candidate.version === WORKSPACE_TOOL_PLAN_VERSION && Array.isArray(candidate.calls) && candidate.calls.every(isWorkspaceToolCall);
}

function isWorkspaceToolCall(call: unknown): call is WorkspaceToolCall {
  if (!call || typeof call !== "object") {
    return false;
  }
  const candidate = call as WorkspaceToolCall;
  return (
    typeof candidate.id === "string" &&
    workspaceToolNames.includes(candidate.name as WorkspaceToolName) &&
    (candidate.name === "workspace_status" || Boolean(candidate.input && typeof candidate.input === "object"))
  );
}

function buildFailureEvidence(call: WorkspaceToolCall, error: unknown): WorkspaceToolEvidence {
  return {
    callId: call.id,
    toolName: call.name,
    ok: false,
    summary: "Workspace operation failed.",
    error: error instanceof Error ? error.message : "Unknown workspace error."
  };
}

function openWorkspaceDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(WORKSPACE_DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(WORKSPACE_DB_STORE);
    };
    request.onerror = () => reject(request.error ?? new Error("Unable to open workspace storage."));
    request.onsuccess = () => resolve(request.result);
  });
}

async function readWorkspaceStore<T>(key: string): Promise<T | undefined> {
  const db = await openWorkspaceDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(WORKSPACE_DB_STORE, "readonly");
    const request = transaction.objectStore(WORKSPACE_DB_STORE).get(key);
    request.onerror = () => reject(request.error ?? new Error("Unable to read workspace storage."));
    request.onsuccess = () => resolve(request.result as T | undefined);
    transaction.oncomplete = () => db.close();
  });
}

async function writeWorkspaceStore<T>(key: string, value: T): Promise<void> {
  const db = await openWorkspaceDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(WORKSPACE_DB_STORE, "readwrite");
    const request = transaction.objectStore(WORKSPACE_DB_STORE).put(value, key);
    request.onerror = () => reject(request.error ?? new Error("Unable to save workspace storage."));
    transaction.onerror = () => reject(transaction.error ?? new Error("Unable to save workspace storage."));
    transaction.oncomplete = () => {
      db.close();
      resolve();
    };
  });
}

async function deleteWorkspaceStore(key: string): Promise<void> {
  const db = await openWorkspaceDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(WORKSPACE_DB_STORE, "readwrite");
    const request = transaction.objectStore(WORKSPACE_DB_STORE).delete(key);
    request.onerror = () => reject(request.error ?? new Error("Unable to clear workspace storage."));
    transaction.onerror = () => reject(transaction.error ?? new Error("Unable to clear workspace storage."));
    transaction.oncomplete = () => {
      db.close();
      resolve();
    };
  });
}
