import type { ActivePageEvidencePacket } from "./activePageEvidence";
import type { ActivePageResearchSeed } from "./activePageResearchSeed";
import type { BrowserTabContext } from "./browserTabContext";
import { formatCandidateForPrompt, type ActivePageSelectedTarget } from "./pageTargets";

export type ActivePageSelectionMemory = {
  selectedTarget: ActivePageSelectedTarget;
  pageUrl?: string;
  pageTitle?: string;
  selectedAt: number;
  activePageSummary?: string;
  researchSeed?: ActivePageResearchSeed;
};

export type SelectionMemoryDecision =
  | {
      status: "reuse";
      memory: ActivePageSelectionMemory;
      reason: string;
    }
  | {
      status: "clear";
      reason: string;
    }
  | {
      status: "ignore";
      reason: string;
    };

const explicitResetPatterns = [
  /\bnew\s+(?:item|product|plan|target|one)\b/i,
  /\bdifferent\s+(?:item|product|plan|target|one)\b/i,
  /\banother\s+(?:item|product|plan|target|one)\b/i,
  /\bignore\s+that\b/i,
  /\bforget\s+that\b/i,
  /\bnot\s+that\s+one\b/i,
  /\bstart\s+over\b/i
];

const targetReferencePatterns = [
  /\bthis\b/i,
  /\bit\b/i,
  /\bthat\s+one\b/i,
  /\bthis\s+(?:product|plan|item|price|deal|option)\b/i,
  /\bthe\s+one\s+i\s+selected\b/i,
  /\bthe\s+selected\s+(?:product|plan|item|price|deal|option)\b/i
];

const followUpTopicPatterns = [
  /\breviews?\b/i,
  /\bratings?\b/i,
  /\bcheaper\b/i,
  /\bprice\b/i,
  /\bpricing\b/i,
  /\bdeal\b/i,
  /\balternatives?\b/i,
  /\bbetter\s+(?:option|choice|deal|model)\b/i,
  /\bdownsides?\b/i,
  /\bpros?\s+and\s+cons?\b/i,
  /\bcompare\b/i,
  /\bnewer\s+model\b/i,
  /\bshould\s+i\s+buy\b/i,
  /\bworth\s+it\b/i,
  /\blegit\b/i
];

const MAX_SELECTION_MEMORY_AGE_MS = 2 * 60 * 60 * 1000;
const TRACKING_QUERY_PARAMS = new Set([
  "fbclid",
  "gclid",
  "gbraid",
  "mc_cid",
  "mc_eid",
  "msclkid",
  "ref",
  "spm",
  "utm_campaign",
  "utm_content",
  "utm_medium",
  "utm_source",
  "utm_term"
]);

export function buildSelectionMemory(input: {
  selectedTarget: ActivePageSelectedTarget;
  activePagePacket?: ActivePageEvidencePacket;
  researchSeed?: ActivePageResearchSeed;
  fallbackTab?: BrowserTabContext;
  selectedAt?: number;
}): ActivePageSelectionMemory {
  return {
    selectedTarget: input.selectedTarget,
    pageUrl: input.activePagePacket?.page.url ?? input.fallbackTab?.url,
    pageTitle: input.activePagePacket?.page.title ?? input.fallbackTab?.title,
    selectedAt: input.selectedAt ?? Date.now(),
    activePageSummary: input.activePagePacket ? summarizeActivePagePacket(input.activePagePacket) : undefined,
    researchSeed: input.researchSeed
  };
}

export function resolveSelectionMemoryForPrompt(
  prompt: string,
  memory: ActivePageSelectionMemory | null,
  currentTab?: BrowserTabContext,
  options: { now?: number; maxAgeMs?: number } = {}
): SelectionMemoryDecision {
  const normalized = prompt.replace(/\s+/g, " ").trim();

  if (matchesAny(normalized, explicitResetPatterns)) {
    return {
      status: "clear",
      reason: "The user explicitly asked to use a different target or ignore the previous selection."
    };
  }

  if (!memory) {
    return {
      status: "ignore",
      reason: "No selected target is available in this session."
    };
  }

  const maxAgeMs = options.maxAgeMs ?? MAX_SELECTION_MEMORY_AGE_MS;
  if ((options.now ?? Date.now()) - memory.selectedAt > maxAgeMs) {
    return {
      status: "clear",
      reason: "The selected target memory is too old to reuse safely."
    };
  }

  if (memory.pageUrl && !currentTab?.url) {
    return {
      status: "ignore",
      reason: "The active tab URL could not be checked for the previous selection."
    };
  }

  if (hasMaterialPageChange(memory.pageUrl, currentTab?.url)) {
    return {
      status: "clear",
      reason: "The active tab URL has changed since the target was selected."
    };
  }

  if (!looksLikeSelectedTargetFollowUp(normalized)) {
    return {
      status: "ignore",
      reason: "The prompt does not appear to refer to the selected target."
    };
  }

  if (mentionsDifferentSpecificTarget(normalized, memory)) {
    return {
      status: "ignore",
      reason: "The prompt appears to mention a different specific target."
    };
  }

  return {
    status: "reuse",
    memory,
    reason: "The prompt appears to be a follow-up about the selected target."
  };
}

export function formatSelectionMemoryLabel(memory: ActivePageSelectionMemory): string {
  return formatCandidateForPrompt(memory.selectedTarget) || memory.selectedTarget.text || "the item";
}

function looksLikeSelectedTargetFollowUp(prompt: string): boolean {
  if (!prompt) {
    return false;
  }

  if (matchesAny(prompt, targetReferencePatterns) && matchesAny(prompt, followUpTopicPatterns)) {
    return true;
  }

  const shortPrompt = prompt.length <= 120;
  return shortPrompt && matchesAny(prompt, followUpTopicPatterns);
}

function hasMaterialPageChange(memoryUrl: string | undefined, currentUrl: string | undefined): boolean {
  if (!memoryUrl || !currentUrl) {
    return false;
  }

  return normalizeComparableUrl(memoryUrl) !== normalizeComparableUrl(currentUrl);
}

function normalizeComparableUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    url.hash = "";
    url.pathname = url.pathname.replace(/\/+$/g, "") || "/";
    const sortedParams = new URLSearchParams();
    Array.from(url.searchParams.entries())
      .filter(([key]) => !isTrackingQueryParam(key))
      .sort(([leftKey, leftValue], [rightKey, rightValue]) => leftKey.localeCompare(rightKey) || leftValue.localeCompare(rightValue))
      .forEach(([key, value]) => {
        sortedParams.append(key, value);
      });
    url.search = sortedParams.toString();
    return url.toString();
  } catch {
    return rawUrl.replace(/#.*$/, "").replace(/\/+$/, "");
  }
}

function isTrackingQueryParam(key: string): boolean {
  const normalized = key.toLowerCase();
  return normalized.startsWith("utm_") || TRACKING_QUERY_PARAMS.has(normalized);
}

function mentionsDifferentSpecificTarget(prompt: string, memory: ActivePageSelectionMemory): boolean {
  if (matchesAny(prompt, targetReferencePatterns)) {
    return false;
  }

  const mentionedTarget = prompt.match(/\b(?:for|about|vs|versus|than)\s+([a-z0-9][a-z0-9+.'-]*(?:\s+[a-z0-9][a-z0-9+.'-]*){0,5})\b/i)?.[1];
  if (!mentionedTarget) {
    return false;
  }

  const promptTokens = meaningfulTokens(mentionedTarget);
  if (promptTokens.length === 0) {
    return false;
  }

  const memoryTokens = new Set(
    meaningfulTokens([
      memory.selectedTarget.title,
      memory.selectedTarget.text,
      memory.selectedTarget.price,
      memory.pageTitle
    ].filter(Boolean).join(" "))
  );
  const overlap = promptTokens.filter((token) => memoryTokens.has(token)).length;
  return overlap === 0;
}

function meaningfulTokens(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 3 && !/^(about|against|and|can|cheaper|compare|for|one|price|pricing|review|reviews|than|the|what|with)$/i.test(token));
}

function summarizeActivePagePacket(packet: ActivePageEvidencePacket): string | undefined {
  const summary = [
    packet.page.title,
    packet.keySignals.slice(0, 3).join(" "),
    packet.caveats.length > 0 ? `Caveats: ${packet.caveats.slice(0, 2).join(" ")}` : undefined
  ]
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  return summary ? compactText(summary, 500) : undefined;
}

function matchesAny(prompt: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(prompt));
}

function compactText(value: string, maxChars: number): string {
  return value.length <= maxChars ? value : value.slice(0, maxChars).trim();
}
