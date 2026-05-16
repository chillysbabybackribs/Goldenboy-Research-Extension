import { buildImplementationPromptFromReference, buildReferenceMarkdown, type UIReference } from "../visualContext";
import { slugifyWorkspaceTopic } from "./artifacts";
import type { WorkspaceRuntime } from "./runtime";
import type { WorkspaceArtifact } from "./types";

export async function saveVisualReferenceToWorkspace(
  runtime: WorkspaceRuntime,
  reference: UIReference
): Promise<WorkspaceArtifact> {
  const slug = slugifyWorkspaceTopic(reference.title || "visual-reference");
  const basePath = `design-references/${slug}`;

  await runtime.execute({
    id: "create-design-references-folder",
    name: "workspace_create_folder",
    input: { path: "design-references" }
  });
  await runtime.execute({
    id: "create-reference-folder",
    name: "workspace_create_folder",
    input: { path: basePath }
  });

  const markdownPath = `${basePath}/reference.md`;
  const metadataPath = `${basePath}/metadata.json`;

  await runtime.execute({
    id: "write-reference-markdown",
    name: "workspace_write_file",
    input: {
      path: markdownPath,
      content: buildReferenceMarkdown(reference),
      overwrite: true
    }
  });
  await runtime.execute({
    id: "write-reference-metadata",
    name: "workspace_write_file",
    input: {
      path: metadataPath,
      content: JSON.stringify(
        {
          ...reference,
          thumbnailDataUrl: reference.thumbnailDataUrl ? "[stored separately]" : undefined,
          metadataWorkspacePath: metadataPath
        },
        null,
        2
      ),
      overwrite: true
    }
  });

  if (reference.thumbnailDataUrl) {
    await runtime.writeBinaryFile(`${basePath}/screenshot.png`, dataUrlToBlob(reference.thumbnailDataUrl), { overwrite: true });
  }

  const artifact = {
    path: markdownPath,
    title: reference.title,
    savedAt: Date.now(),
    prompt: `Saved visual reference: ${reference.title}`
  };
  runtime.setLastArtifact(artifact);
  return artifact;
}

export async function saveImplementationPromptToWorkspace(
  runtime: WorkspaceRuntime,
  reference: UIReference
): Promise<WorkspaceArtifact> {
  const path = `prompts/${slugifyWorkspaceTopic(reference.title || "visual-reference")}-implementation.md`;
  await runtime.execute({
    id: "create-prompts-folder",
    name: "workspace_create_folder",
    input: { path: "prompts" }
  });
  await runtime.execute({
    id: "write-visual-implementation-prompt",
    name: "workspace_write_file",
    input: {
      path,
      content: buildImplementationPromptFromReference(reference),
      overwrite: true
    }
  });

  const artifact = {
    path,
    title: `Implementation prompt: ${reference.title}`,
    savedAt: Date.now(),
    prompt: `Create implementation prompt from visual reference: ${reference.title}`
  };
  runtime.setLastArtifact(artifact);
  return artifact;
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header = "", data = ""] = dataUrl.split(",", 2);
  const mediaType = header.match(/^data:([^;]+);base64$/)?.[1] ?? "application/octet-stream";
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type: mediaType });
}
