import { slugifyWorkspaceTopic } from "./artifacts";
import type { WorkspaceArtifact, WorkspaceRuntimeState, WorkspaceToolEvidence, WorkspaceToolPlan } from "./types";
import { WORKSPACE_TOOL_PLAN_VERSION } from "./types";

export type WorkspaceCommandPlan = {
  kind: "status" | "create_folder" | "list" | "read" | "append" | "write_prompt";
  plan: WorkspaceToolPlan;
  pendingNotice: string;
  describeEvidence: (evidence: WorkspaceToolEvidence[]) => string;
  artifact?: WorkspaceArtifact;
};

export function buildWorkspaceCommandPlan(prompt: string, state: WorkspaceRuntimeState): WorkspaceCommandPlan | null {
  const normalized = prompt.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return null;
  }

  const status = buildStatusCommand(normalized);
  if (status) {
    return status;
  }

  const createFolder = buildCreateFolderCommand(normalized);
  if (createFolder) {
    return createFolder;
  }

  const writePrompt = buildPromptSaveCommand(normalized);
  if (writePrompt) {
    return writePrompt;
  }

  const list = buildListCommand(normalized);
  if (list) {
    return list;
  }

  const readFile = buildReadFileCommand(normalized);
  if (readFile) {
    return readFile;
  }

  const artifact = state.lastArtifact;
  if (!artifact) {
    return null;
  }

  if (looksLikeReadSavedArtifact(normalized)) {
    return {
      kind: "read",
      pendingNotice: `Opening ${artifact.path}`,
      plan: {
        version: WORKSPACE_TOOL_PLAN_VERSION,
        reason: "Read the saved workspace artifact referenced by the user.",
        calls: [
          {
            id: "read-last-artifact",
            name: "workspace_read_file",
            input: { path: artifact.path }
          }
        ]
      },
      describeEvidence: (evidence) => {
        const read = firstSuccessfulEvidence(evidence);
        return read?.content ?? "The saved workspace file was empty.";
      }
    };
  }

  if (looksLikeAppendSavedArtifact(normalized)) {
    return {
      kind: "append",
      pendingNotice: `Updating ${artifact.path}`,
      plan: {
        version: WORKSPACE_TOOL_PLAN_VERSION,
        reason: "Append follow-up notes to the saved workspace artifact referenced by the user.",
        calls: [
          {
            id: "append-last-artifact",
            name: "workspace_append_file",
            input: {
              path: artifact.path,
              content: buildFollowUpAppendContent(normalized)
            }
          }
        ]
      },
      describeEvidence: (evidence) => describeWriteEvidence(evidence, `Updated \`${artifact.path}\`.`)
    };
  }

  return null;
}

function buildStatusCommand(prompt: string): WorkspaceCommandPlan | null {
  if (!looksLikeWorkspaceStatusQuestion(prompt)) {
    return null;
  }

  return {
    kind: "status",
    pendingNotice: "Checking workspace",
    plan: {
      version: WORKSPACE_TOOL_PLAN_VERSION,
      reason: "Report the selected workspace root.",
      calls: [
        {
          id: "workspace-status",
          name: "workspace_status"
        }
      ]
    },
    describeEvidence: (evidence) => {
      const status = firstSuccessfulEvidence(evidence);
      if (!status?.rootName) {
        return "No workspace folder is connected yet. Use Connect to choose a folder, then I can read and write inside that selected workspace tree.";
      }
      return [
        `The connected workspace root is \`${status.rootName}\`.`,
        "",
        "All workspace paths are relative to that selected folder. Browser folder handles expose the selected folder name, not the full absolute system path."
      ].join("\n");
    }
  };
}

function buildReadFileCommand(prompt: string): WorkspaceCommandPlan | null {
  if (!/\b(open|read|show)\b/i.test(prompt) || !/\b(file|workspace|report|notes?|prompt)\b/i.test(prompt)) {
    return null;
  }

  const path = extractWorkspacePath(prompt);
  if (!path) {
    return null;
  }

  return {
    kind: "read",
    pendingNotice: `Opening ${path}`,
    plan: {
      version: WORKSPACE_TOOL_PLAN_VERSION,
      reason: "Read the workspace file explicitly requested by the user.",
      calls: [
        {
          id: "read-workspace-file",
          name: "workspace_read_file",
          input: { path }
        }
      ]
    },
    describeEvidence: (evidence) => {
      const read = firstSuccessfulEvidence(evidence);
      return read?.content ?? evidence.find((entry) => !entry.ok)?.error ?? "Workspace file read failed.";
    }
  };
}

function buildListCommand(prompt: string): WorkspaceCommandPlan | null {
  if (!/\b(list|show)\b/i.test(prompt) || !/\b(workspace|files?|folders?|research|notes?|prompts?)\b/i.test(prompt)) {
    return null;
  }

  const path =
    /\bresearch\b/i.test(prompt)
      ? "research"
      : /\bnotes?\b/i.test(prompt)
        ? "notes"
        : /\bprompts?\b/i.test(prompt)
          ? "prompts"
          : "";

  return {
    kind: "list",
    pendingNotice: path ? `Listing ${path}` : "Listing workspace",
    plan: {
      version: WORKSPACE_TOOL_PLAN_VERSION,
      reason: "List workspace files or folders requested by the user.",
      calls: [
        {
          id: "list-workspace",
          name: "workspace_list",
          input: { path }
        }
      ]
    },
    describeEvidence: (evidence) => {
      const listEvidence = firstSuccessfulEvidence(evidence);
      if (!listEvidence) {
        return evidence.find((entry) => !entry.ok)?.error ?? "Workspace listing failed.";
      }
      const entries = listEvidence.entries ?? [];
      if (entries.length === 0) {
        return path ? `\`${path}\` is empty.` : "The workspace root is empty.";
      }
      return entries.map((entry) => `- ${entry.kind === "directory" ? "Folder" : "File"}: \`${entry.path}\``).join("\n");
    }
  };
}

function buildCreateFolderCommand(prompt: string): WorkspaceCommandPlan | null {
  const match = prompt.match(/\bcreate\s+(?:a\s+)?(?:(research|notes?|prompts?)\s+)?folder(?:\s+(?:for|called|named)\s+(.+))?$/i);
  if (!match) {
    return null;
  }

  const folderType = match[1]?.toLowerCase();
  const label = cleanCommandSubject(match[2] ?? folderType ?? "workspace");
  const base =
    folderType?.startsWith("research")
      ? "research"
      : folderType?.startsWith("prompt")
        ? "prompts"
        : folderType?.startsWith("note")
          ? "notes"
          : "";
  const leaf = label && label !== folderType ? slugifyWorkspaceTopic(label) : "";
  const path = [base, leaf].filter(Boolean).join("/") || slugifyWorkspaceTopic(label);

  return {
    kind: "create_folder",
    pendingNotice: `Creating ${path}`,
    plan: {
      version: WORKSPACE_TOOL_PLAN_VERSION,
      reason: "Create a folder inside the selected workspace root.",
      calls: [
        {
          id: "create-folder",
          name: "workspace_create_folder",
          input: { path }
        }
      ]
    },
    describeEvidence: (evidence) => describeWriteEvidence(evidence, `Created folder \`${path}\`.`)
  };
}

function buildPromptSaveCommand(prompt: string): WorkspaceCommandPlan | null {
  if (!/\bsave\b/i.test(prompt) || !/\b(codex\s+prompt|implementation\s+prompt|prompt)\b/i.test(prompt)) {
    return null;
  }

  const title = extractQuotedText(prompt) ?? prompt.replace(/\bsave\b/gi, "").replace(/\b(to|as|the|a|codex|implementation|prompt|workspace|file)\b/gi, " ").trim();
  const path = `prompts/${slugifyWorkspaceTopic(title || "implementation-prompt")}.md`;
  const content = buildImplementationPromptMarkdown(prompt);
  const savedAt = Date.now();

  return {
    kind: "write_prompt",
    pendingNotice: `Saving ${path}`,
    artifact: {
      path,
      title: title || "Implementation prompt",
      savedAt,
      prompt
    },
    plan: {
      version: WORKSPACE_TOOL_PLAN_VERSION,
      reason: "Save a user-requested implementation prompt inside the selected workspace root.",
      calls: [
        {
          id: "create-prompts-folder",
          name: "workspace_create_folder",
          input: { path: "prompts" }
        },
        {
          id: "write-implementation-prompt",
          name: "workspace_write_file",
          input: {
            path,
            content,
            overwrite: false
          }
        }
      ]
    },
    describeEvidence: (evidence) => describeWriteEvidence(evidence, `Saved prompt to \`${path}\`.`)
  };
}

function looksLikeReadSavedArtifact(prompt: string): boolean {
  return /\b(open|read|show)\b/i.test(prompt) && /\b(report|file|artifact|workspace|saved|notes?)\b/i.test(prompt);
}

function looksLikeAppendSavedArtifact(prompt: string): boolean {
  return /\b(append|add|update)\b/i.test(prompt) && /\b(report|file|artifact|workspace|saved|notes?|source|steps?)\b/i.test(prompt);
}

function buildFollowUpAppendContent(prompt: string): string {
  return [
    "",
    "",
    `### Follow-up - ${new Date().toLocaleString()}`,
    "",
    prompt.trim()
  ].join("\n");
}

function buildImplementationPromptMarkdown(prompt: string): string {
  return [
    "# Codex Prompt",
    "",
    `Saved: ${new Date().toLocaleString()}`,
    "",
    "## Request",
    "",
    prompt.trim(),
    "",
    "## Notes",
    "",
    "- "
  ].join("\n");
}

function describeWriteEvidence(evidence: WorkspaceToolEvidence[], successMessage: string): string {
  const failed = evidence.find((entry) => !entry.ok);
  if (failed) {
    return failed.error ?? "Workspace operation failed.";
  }
  return successMessage;
}

function firstSuccessfulEvidence(evidence: WorkspaceToolEvidence[]): WorkspaceToolEvidence | undefined {
  return evidence.find((entry) => entry.ok);
}

function looksLikeWorkspaceStatusQuestion(prompt: string): boolean {
  return (
    /\b(pwd|current\s+(?:directory|folder|workspace)|which\s+(?:directory|folder|workspace)|what\s+(?:directory|folder|workspace)|where\s+are\s+we)\b/i.test(prompt) ||
    (/\b(workspace|directory|folder)\b/i.test(prompt) && /\b(connected|selected|using|in)\b/i.test(prompt))
  );
}

function cleanCommandSubject(subject: string): string {
  return subject
    .replace(/\b(in|inside|to)\s+(?:the\s+)?workspace\b/gi, "")
    .replace(/[.?!]+$/g, "")
    .trim();
}

function extractQuotedText(prompt: string): string | undefined {
  return prompt.match(/"([^"]+)"/)?.[1]?.trim() || prompt.match(/'([^']+)'/)?.[1]?.trim();
}

function extractWorkspacePath(prompt: string): string | undefined {
  const backticked = prompt.match(/`([^`]+)`/)?.[1]?.trim();
  if (backticked) {
    return backticked;
  }

  const quoted = extractQuotedText(prompt);
  if (quoted && /[/.]/.test(quoted)) {
    return quoted;
  }

  const afterFile = prompt.match(/\b(?:file|path)\s+([a-zA-Z0-9][^\s]*\/[^\s]+|[a-zA-Z0-9][^\s]*\.[a-zA-Z0-9]{1,8})/i)?.[1];
  if (afterFile) {
    return afterFile.replace(/[.,?!]+$/g, "");
  }

  return undefined;
}
