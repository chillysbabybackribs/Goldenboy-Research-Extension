export type MessageRole = "user" | "assistant";

export interface ChatMessage {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: number;
  researchSources?: unknown;
  workspaceSaveCandidate?: boolean;
  generatedPrompt?: boolean;
  workspaceArtifact?: {
    path: string;
    savedAt: number;
  };
}
