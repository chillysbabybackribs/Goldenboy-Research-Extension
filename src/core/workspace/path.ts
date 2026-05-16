const WINDOWS_ABSOLUTE_PATH_PATTERN = /^[a-zA-Z]:[\\/]/;
const FILE_URL_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

export type NormalizedWorkspacePath = {
  path: string;
  segments: string[];
};

export function normalizeWorkspacePath(input: string | undefined, options: { allowRoot?: boolean } = {}): NormalizedWorkspacePath {
  const rawPath = typeof input === "string" ? input.trim() : "";
  const allowRoot = options.allowRoot ?? false;

  if (!rawPath) {
    if (allowRoot) {
      return { path: "", segments: [] };
    }
    throw new Error("Workspace path is required.");
  }

  if (
    rawPath.startsWith("/") ||
    rawPath.startsWith("\\") ||
    WINDOWS_ABSOLUTE_PATH_PATTERN.test(rawPath) ||
    FILE_URL_PATTERN.test(rawPath)
  ) {
    throw new Error("Workspace paths must be relative to the selected workspace root.");
  }

  const segments = rawPath
    .replace(/\\/g, "/")
    .split("/")
    .filter((segment) => segment.length > 0 && segment !== ".");

  if (segments.length === 0) {
    if (allowRoot) {
      return { path: "", segments: [] };
    }
    throw new Error("Workspace path is required.");
  }

  for (const segment of segments) {
    if (segment === "..") {
      throw new Error("Workspace paths cannot escape the selected workspace root.");
    }
    if (segment.includes("\0")) {
      throw new Error("Workspace paths cannot contain null bytes.");
    }
  }

  return {
    path: segments.join("/"),
    segments
  };
}

export function joinWorkspacePath(parent: string, child: string): string {
  return parent ? `${parent}/${child}` : child;
}
