import type { SavedResearchArtifactInput, WorkspaceToolEvidence } from "./types";

const DEFAULT_RESEARCH_TITLE = "Research Report";

export function slugifyWorkspaceTopic(input: string): string {
  const slug = input
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72)
    .replace(/-+$/g, "");

  return slug || "research-report";
}

export function buildResearchArtifactPath(prompt: string, duplicateIndex = 1): string {
  const suffix = duplicateIndex <= 1 ? "" : `-${duplicateIndex}`;
  return `research/${slugifyWorkspaceTopic(prompt)}${suffix}.md`;
}

export function buildResearchArtifactMarkdown(input: SavedResearchArtifactInput): string {
  const savedAt = input.now ?? new Date();
  const title = buildResearchTitle(input.prompt);
  const sourcesSummary = input.sourcesSummary?.trim() || "No separate source summary was available.";

  return [
    `# ${title}`,
    "",
    `Saved: ${savedAt.toLocaleString()}`,
    "",
    "## Original Prompt",
    "",
    input.prompt.trim() || "(No prompt recorded.)",
    "",
    "## Answer",
    "",
    input.answer.trim() || "(No answer recorded.)",
    "",
    "## Sources / Evidence Summary",
    "",
    sourcesSummary,
    "",
    "## Follow-up Notes",
    "",
    "- "
  ].join("\n");
}

export function buildResearchTitle(prompt: string): string {
  const compact = prompt.replace(/\s+/g, " ").trim();
  if (!compact) {
    return DEFAULT_RESEARCH_TITLE;
  }

  const title = compact.length > 90 ? `${compact.slice(0, 87).trim()}...` : compact;
  return title.charAt(0).toUpperCase() + title.slice(1);
}

export function summarizeResearchSources(packet: unknown): string | undefined {
  if (!packet || typeof packet !== "object") {
    return undefined;
  }

  const candidate = packet as {
    summary?: { extractedSourceCount?: number; evidenceStatus?: string };
    extractedSources?: Array<{ title?: string; url?: string; domain?: string; contribution?: string; compactNote?: string }>;
    failures?: Array<{ url?: string; reason?: string }>;
  };
  const lines: string[] = [];

  if (candidate.summary) {
    const count = typeof candidate.summary.extractedSourceCount === "number" ? candidate.summary.extractedSourceCount : 0;
    const status = candidate.summary.evidenceStatus ? `, status: ${candidate.summary.evidenceStatus}` : "";
    lines.push(`Evidence sources extracted: ${count}${status}.`);
  }

  for (const source of candidate.extractedSources ?? []) {
    const label = source.title || source.domain || source.url || "Untitled source";
    const note = source.compactNote || source.contribution || "";
    lines.push(`- ${label}${source.url ? ` (${source.url})` : ""}${note ? `: ${note}` : ""}`);
  }

  for (const failure of candidate.failures ?? []) {
    lines.push(`- Extraction issue${failure.url ? ` for ${failure.url}` : ""}: ${failure.reason || "unknown failure"}`);
  }

  return lines.length > 0 ? lines.join("\n") : undefined;
}

export function findWrittenPath(evidence: WorkspaceToolEvidence[]): string | undefined {
  return [...evidence].reverse().find((entry) => entry.ok && entry.path)?.path;
}
