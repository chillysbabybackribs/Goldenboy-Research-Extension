import {
  buildResearchArtifactMarkdown,
  buildResearchArtifactPath
} from "./artifacts";
import type { WorkspaceRuntime } from "./runtime";
import type { SavedResearchArtifactInput, WorkspaceArtifact } from "./types";

export async function saveResearchArtifactToWorkspace(
  runtime: WorkspaceRuntime,
  input: SavedResearchArtifactInput
): Promise<WorkspaceArtifact> {
  const markdown = buildResearchArtifactMarkdown(input);

  await runtime.execute({
    id: "create-research-folder",
    name: "workspace_create_folder",
    input: { path: "research" }
  });

  for (let duplicateIndex = 1; duplicateIndex <= 100; duplicateIndex += 1) {
    const path = buildResearchArtifactPath(input.prompt, duplicateIndex);
    try {
      await runtime.execute({
        id: `write-research-${duplicateIndex}`,
        name: "workspace_write_file",
        input: {
          path,
          content: markdown,
          overwrite: false
        }
      });
      const artifact = {
        path,
        title: input.prompt,
        savedAt: Date.now(),
        prompt: input.prompt
      };
      runtime.setLastArtifact(artifact);
      return artifact;
    } catch (error) {
      if (!isFileAlreadyExistsError(error)) {
        throw error;
      }
    }
  }

  throw new Error("Could not choose an unused research filename.");
}

function isFileAlreadyExistsError(error: unknown): boolean {
  return error instanceof Error && /already exists/i.test(error.message);
}
