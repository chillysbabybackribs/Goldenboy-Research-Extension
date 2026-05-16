import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  WorkspaceRuntime,
  buildResearchArtifactMarkdown,
  buildWorkspaceCommandPlan,
  normalizeWorkspacePath,
  saveResearchArtifactToWorkspace,
  selectWorkspaceFolder,
  summarizeResearchSources
} from "./index";

class MemoryFileHandle {
  readonly kind = "file";

  constructor(
    public readonly name: string,
    private content = ""
  ) {}

  async getFile() {
    const content = this.content;
    return {
      size: new Blob([content]).size,
      async text() {
        return content;
      }
    } as File;
  }

  async createWritable() {
    let nextContent = "";
    return {
      write: async (value: string | Blob) => {
        nextContent = typeof value === "string" ? value : await value.text();
      },
      close: async () => {
        this.content = nextContent;
      }
    };
  }
}

class MemoryDirectoryHandle {
  readonly kind = "directory";
  private readonly directories = new Map<string, MemoryDirectoryHandle>();
  private readonly files = new Map<string, MemoryFileHandle>();

  constructor(public readonly name: string) {}

  async queryPermission() {
    return "granted" as PermissionState;
  }

  async requestPermission() {
    return "granted" as PermissionState;
  }

  async getDirectoryHandle(name: string, options: { create?: boolean } = {}) {
    const existing = this.directories.get(name);
    if (existing) {
      return existing;
    }
    if (!options.create) {
      throw new Error(`Directory not found: ${name}`);
    }
    const directory = new MemoryDirectoryHandle(name);
    this.directories.set(name, directory);
    return directory;
  }

  async getFileHandle(name: string, options: { create?: boolean } = {}) {
    const existing = this.files.get(name);
    if (existing) {
      return existing;
    }
    if (!options.create) {
      throw new Error(`File not found: ${name}`);
    }
    const file = new MemoryFileHandle(name);
    this.files.set(name, file);
    return file;
  }

  async *entries(): AsyncIterableIterator<[string, FileSystemHandle]> {
    for (const entry of this.directories.values()) {
      yield [entry.name, entry as unknown as FileSystemHandle];
    }
    for (const entry of this.files.values()) {
      yield [entry.name, entry as unknown as FileSystemHandle];
    }
  }

  async read(path: string) {
    const segments = path.split("/");
    let directory: MemoryDirectoryHandle = this;
    for (const segment of segments.slice(0, -1)) {
      directory = await directory.getDirectoryHandle(segment);
    }
    const file = await directory.getFileHandle(segments.at(-1) ?? "");
    return file.getFile().then((value) => value.text());
  }
}

function createRuntime() {
  const root = new MemoryDirectoryHandle("project-root");
  return {
    root,
    runtime: new WorkspaceRuntime(root as unknown as FileSystemDirectoryHandle)
  };
}

describe("workspace runtime", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports disconnected state and rejects file operations before connect", async () => {
    const runtime = new WorkspaceRuntime();

    await expect(runtime.execute({ id: "read", name: "workspace_read_file", input: { path: "notes.md" } })).rejects.toThrow(
      "No workspace folder is connected"
    );
    await expect(runtime.execute({ id: "status", name: "workspace_status" })).resolves.toMatchObject({
      ok: true,
      rootName: undefined
    });
    expect(runtime.status()).toEqual({ connected: false });
  });

  it("connects a mocked selected folder as the workspace root", async () => {
    const root = new MemoryDirectoryHandle("selected-project");
    vi.stubGlobal("showDirectoryPicker", vi.fn().mockResolvedValue(root));

    const handle = await selectWorkspaceFolder();
    const runtime = new WorkspaceRuntime();
    const status = runtime.connect(handle);

    expect((globalThis as typeof globalThis & { showDirectoryPicker: unknown }).showDirectoryPicker).toHaveBeenCalledWith({ mode: "readwrite" });
    expect(status).toMatchObject({ connected: true, rootName: "selected-project" });
  });

  it("treats the selected folder as the root and allows nested read/write", async () => {
    const { runtime } = createRuntime();

    await runtime.execute({
      id: "write",
      name: "workspace_write_file",
      input: { path: "docs/deep/notes.md", content: "nested", overwrite: false }
    });

    await expect(runtime.execute({ id: "read", name: "workspace_read_file", input: { path: "docs/deep/notes.md" } })).resolves.toMatchObject({
      ok: true,
      content: "nested",
      path: "docs/deep/notes.md"
    });
  });

  it("rejects traversal and absolute paths outside the selected root", () => {
    expect(() => normalizeWorkspacePath("../secrets.txt")).toThrow("escape");
    expect(() => normalizeWorkspacePath("docs/../../secrets.txt")).toThrow("escape");
    expect(() => normalizeWorkspacePath("/etc/passwd")).toThrow("relative");
    expect(() => normalizeWorkspacePath("C:\\Users\\name\\secret.txt")).toThrow("relative");
    expect(() => normalizeWorkspacePath("file:///tmp/secret.txt")).toThrow("relative");
  });

  it("rejects path escape attempts during runtime operations", async () => {
    const { runtime } = createRuntime();

    await expect(runtime.execute({ id: "bad", name: "workspace_write_file", input: { path: "../secret.md", content: "no" } })).rejects.toThrow(
      "escape"
    );
    await expect(runtime.execute({ id: "bad-abs", name: "workspace_read_file", input: { path: "/tmp/secret.md" } })).rejects.toThrow(
      "relative"
    );
  });

  it("lists files and folders", async () => {
    const { runtime } = createRuntime();

    await runtime.execute({ id: "folder", name: "workspace_create_folder", input: { path: "research" } });
    await runtime.execute({ id: "write", name: "workspace_write_file", input: { path: "notes.md", content: "hello" } });

    await expect(runtime.execute({ id: "list", name: "workspace_list", input: {} })).resolves.toMatchObject({
      ok: true,
      entries: [
        { name: "research", path: "research", kind: "directory" },
        { name: "notes.md", path: "notes.md", kind: "file" }
      ]
    });
  });

  it("reads, writes, appends, updates, and creates folders", async () => {
    const { runtime } = createRuntime();

    await runtime.execute({ id: "folder", name: "workspace_create_folder", input: { path: "notes" } });
    await runtime.execute({ id: "write", name: "workspace_write_file", input: { path: "notes/day.md", content: "one" } });
    await runtime.execute({ id: "append", name: "workspace_append_file", input: { path: "notes/day.md", content: "\ntwo" } });

    await expect(runtime.execute({ id: "read", name: "workspace_read_file", input: { path: "notes/day.md" } })).resolves.toMatchObject({
      content: "one\ntwo"
    });

    await runtime.execute({ id: "update", name: "workspace_update_file", input: { path: "notes/day.md", content: "updated" } });
    await expect(runtime.execute({ id: "read2", name: "workspace_read_file", input: { path: "notes/day.md" } })).resolves.toMatchObject({
      content: "updated"
    });
  });

  it("saves browser research answers into research topic markdown", async () => {
    const { runtime, root } = createRuntime();

    const artifact = await saveResearchArtifactToWorkspace(runtime, {
      prompt: "Latest AI browser tooling",
      answer: "Browser-native AI assistants are moving quickly.",
      sourcesSummary: "- Source A: useful evidence",
      now: new Date("2026-05-15T12:00:00Z")
    });

    expect(artifact.path).toBe("research/latest-ai-browser-tooling.md");
    await expect(root.read(artifact.path)).resolves.toContain("## Follow-up Notes");
    await expect(root.read(artifact.path)).resolves.toContain("Browser-native AI assistants");
  });

  it("includes available source evidence in saved research markdown", async () => {
    const { runtime, root } = createRuntime();
    const sourcesSummary = summarizeResearchSources({
      summary: { extractedSourceCount: 1, evidenceStatus: "partial" },
      extractedSources: [{ title: "Docs", url: "https://docs.example/", compactNote: "Official details." }]
    });

    const artifact = await saveResearchArtifactToWorkspace(runtime, {
      prompt: "AI docs",
      answer: "Answer",
      sourcesSummary
    });

    await expect(root.read(artifact.path)).resolves.toContain("Docs (https://docs.example/): Official details.");
  });

  it("uses deterministic duplicate filenames instead of overwriting", async () => {
    const { runtime, root } = createRuntime();
    const input = {
      prompt: "AI tooling",
      answer: "First report",
      now: new Date("2026-05-15T12:00:00Z")
    };

    const first = await saveResearchArtifactToWorkspace(runtime, input);
    const second = await saveResearchArtifactToWorkspace(runtime, { ...input, answer: "Second report" });

    expect(first.path).toBe("research/ai-tooling.md");
    expect(second.path).toBe("research/ai-tooling-2.md");
    await expect(root.read(first.path)).resolves.toContain("First report");
    await expect(root.read(second.path)).resolves.toContain("Second report");
  });

  it("surfaces file operation failures cleanly in plan evidence", async () => {
    const { runtime } = createRuntime();

    const evidence = await runtime.executePlan({
      version: 1,
      calls: [{ id: "bad", name: "workspace_read_file", input: { path: "missing.md" } }]
    });

    expect(evidence[0]).toMatchObject({
      ok: false,
      summary: "Workspace operation failed."
    });
    expect(evidence[0]?.error).toContain("File not found");
  });

  it("keeps the saved artifact in session state for follow-up turns", async () => {
    const { runtime } = createRuntime();

    const artifact = await saveResearchArtifactToWorkspace(runtime, {
      prompt: "AI tools",
      answer: "Saved answer"
    });

    expect(runtime.getState().lastArtifact).toMatchObject({
      path: artifact.path,
      prompt: "AI tools"
    });
  });

  it("can append follow-up notes to the saved artifact from session state", async () => {
    const { runtime, root } = createRuntime();
    const artifact = await saveResearchArtifactToWorkspace(runtime, {
      prompt: "AI tools",
      answer: "Saved answer"
    });

    await runtime.execute({
      id: "append-follow-up",
      name: "workspace_append_file",
      input: {
        path: runtime.getState().lastArtifact?.path ?? "",
        content: "\n\n### Follow-up\n\nNext steps."
      }
    });

    expect(runtime.getState().lastArtifact?.path).toBe(artifact.path);
    await expect(root.read(artifact.path)).resolves.toContain("Next steps.");
  });

  it("builds deterministic plans for creating workspace folders from follow-up prompts", async () => {
    const { runtime } = createRuntime();
    const command = buildWorkspaceCommandPlan("create a research folder for AI tools", runtime.getState());

    expect(command?.plan.calls).toEqual([
      {
        id: "create-folder",
        name: "workspace_create_folder",
        input: { path: "research/ai-tools" }
      }
    ]);

    const evidence = await runtime.executePlan(command?.plan ?? { version: 1, calls: [] });
    expect(command?.describeEvidence(evidence)).toBe("Created folder `research/ai-tools`.");
  });

  it("answers workspace status questions through deterministic workspace status", async () => {
    const { runtime } = createRuntime();
    const command = buildWorkspaceCommandPlan("which directory are we in?", runtime.getState());
    const evidence = await runtime.executePlan(command?.plan ?? { version: 1, calls: [] });

    expect(command?.kind).toBe("status");
    expect(command?.describeEvidence(evidence)).toContain("`project-root`");
    expect(command?.describeEvidence(evidence)).toContain("relative to that selected folder");
  });

  it("answers workspace status questions when disconnected without calling the model", async () => {
    const runtime = new WorkspaceRuntime();
    const command = buildWorkspaceCommandPlan("pwd", runtime.getState());
    const evidence = await runtime.executePlan(command?.plan ?? { version: 1, calls: [] });

    expect(command?.kind).toBe("status");
    expect(command?.describeEvidence(evidence)).toContain("No workspace folder is connected yet");
  });

  it("builds deterministic plans for listing workspace folders", async () => {
    const { runtime } = createRuntime();
    await runtime.execute({ id: "folder", name: "workspace_create_folder", input: { path: "research" } });
    await runtime.execute({ id: "write", name: "workspace_write_file", input: { path: "research/report.md", content: "hello" } });

    const command = buildWorkspaceCommandPlan("list research files", runtime.getState());
    const evidence = await runtime.executePlan(command?.plan ?? { version: 1, calls: [] });

    expect(command?.describeEvidence(evidence)).toContain("`research/report.md`");
  });

  it("builds deterministic plans for reading and appending the saved artifact", async () => {
    const { runtime, root } = createRuntime();
    const artifact = await saveResearchArtifactToWorkspace(runtime, {
      prompt: "AI tools",
      answer: "Saved answer"
    });

    const readCommand = buildWorkspaceCommandPlan("open the report we just saved", runtime.getState());
    const readEvidence = await runtime.executePlan(readCommand?.plan ?? { version: 1, calls: [] });
    expect(readCommand?.describeEvidence(readEvidence)).toContain("Saved answer");

    const appendCommand = buildWorkspaceCommandPlan("append next steps to that report", runtime.getState());
    const appendEvidence = await runtime.executePlan(appendCommand?.plan ?? { version: 1, calls: [] });
    expect(appendCommand?.describeEvidence(appendEvidence)).toBe(`Updated \`${artifact.path}\`.`);
    await expect(root.read(artifact.path)).resolves.toContain("append next steps to that report");
  });

  it("builds deterministic plans for reading explicit workspace file paths", async () => {
    const { runtime } = createRuntime();
    await runtime.execute({ id: "write", name: "workspace_write_file", input: { path: "notes/today.md", content: "today notes" } });

    const command = buildWorkspaceCommandPlan("read file `notes/today.md`", runtime.getState());
    const evidence = await runtime.executePlan(command?.plan ?? { version: 1, calls: [] });

    expect(command?.plan.calls).toEqual([
      {
        id: "read-workspace-file",
        name: "workspace_read_file",
        input: { path: "notes/today.md" }
      }
    ]);
    expect(command?.describeEvidence(evidence)).toBe("today notes");
  });

  it("builds deterministic plans for saving implementation prompts", async () => {
    const { runtime, root } = createRuntime();
    const command = buildWorkspaceCommandPlan('turn this into a Codex prompt and save it "workspace integration"', runtime.getState());

    const evidence = await runtime.executePlan(command?.plan ?? { version: 1, calls: [] });

    expect(command?.artifact?.path).toBe("prompts/workspace-integration.md");
    expect(command?.describeEvidence(evidence)).toBe("Saved prompt to `prompts/workspace-integration.md`.");
    await expect(root.read("prompts/workspace-integration.md")).resolves.toContain("# Codex Prompt");
  });

  it("builds research markdown with prompt, answer, sources, and notes sections", () => {
    const markdown = buildResearchArtifactMarkdown({
      prompt: "compare AI tools",
      answer: "Use the tool that fits the workflow.",
      sourcesSummary: "- docs"
    });

    expect(markdown).toContain("# Compare AI tools");
    expect(markdown).toContain("## Original Prompt");
    expect(markdown).toContain("## Answer");
    expect(markdown).toContain("## Sources / Evidence Summary");
    expect(markdown).toContain("## Follow-up Notes");
  });
});
