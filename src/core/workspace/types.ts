export const WORKSPACE_TOOL_PLAN_VERSION = 1;

export const workspaceToolNames = [
  "workspace_status",
  "workspace_list",
  "workspace_read_file",
  "workspace_write_file",
  "workspace_append_file",
  "workspace_create_folder",
  "workspace_update_file"
] as const;

export type WorkspaceToolName = (typeof workspaceToolNames)[number];

export type WorkspaceStatus = {
  connected: boolean;
  rootName?: string;
  permission?: PermissionState | "unknown";
  error?: string;
};

export type WorkspaceEntry = {
  name: string;
  path: string;
  kind: "file" | "directory";
};

export type WorkspaceToolCall =
  | {
      id: string;
      name: "workspace_status";
      input?: Record<string, never>;
    }
  | {
      id: string;
      name: "workspace_list";
      input: {
        path?: string;
      };
    }
  | {
      id: string;
      name: "workspace_read_file";
      input: {
        path: string;
      };
    }
  | {
      id: string;
      name: "workspace_write_file";
      input: {
        path: string;
        content: string;
        overwrite?: boolean;
      };
    }
  | {
      id: string;
      name: "workspace_append_file";
      input: {
        path: string;
        content: string;
      };
    }
  | {
      id: string;
      name: "workspace_create_folder";
      input: {
        path: string;
      };
    }
  | {
      id: string;
      name: "workspace_update_file";
      input: {
        path: string;
        content: string;
      };
    };

export type WorkspaceToolPlan = {
  version: typeof WORKSPACE_TOOL_PLAN_VERSION;
  reason?: string;
  calls: WorkspaceToolCall[];
};

export type WorkspaceToolEvidence = {
  callId: string;
  toolName: WorkspaceToolName;
  ok: boolean;
  summary: string;
  path?: string;
  rootName?: string;
  entries?: WorkspaceEntry[];
  content?: string;
  bytes?: number;
  error?: string;
};

export type WorkspaceArtifact = {
  path: string;
  title: string;
  savedAt: number;
  prompt: string;
};

export type SavedResearchArtifactInput = {
  prompt: string;
  answer: string;
  sourcesSummary?: string;
  now?: Date;
};

export type WorkspaceRuntimeState = {
  status: WorkspaceStatus;
  lastArtifact?: WorkspaceArtifact;
};
