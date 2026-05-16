export const TARGET_CONFIRMATION_MESSAGE_TYPE = "knowledgeSidebar.targetConfirmation";

export type PageTargetKind =
  | "price"
  | "product"
  | "pricing_plan"
  | "listing"
  | "table_row"
  | "section"
  | "link"
  | "unknown";

export type PageTargetCandidate = {
  id: string;
  kind: PageTargetKind;
  label: string;
  text: string;
  price?: string;
  title?: string;
  url?: string;
  nearbyText: string;
  confidence: "high" | "medium" | "low";
  boundingBox: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
};

export type ActivePageSelectedTarget = {
  kind: PageTargetKind;
  title?: string;
  price?: string;
  url?: string;
  text: string;
};

export type TargetConfirmationRequest = {
  prompt: string;
  candidates: PageTargetCandidate[];
  guessedCandidateId?: string;
  reason: string;
};

export type TargetConfirmationRuntimeRequest =
  | {
      type: typeof TARGET_CONFIRMATION_MESSAGE_TYPE;
      action: "inspect_active_page_targets";
    }
  | {
      type: typeof TARGET_CONFIRMATION_MESSAGE_TYPE;
      action: "confirm_active_page_target";
      request: TargetConfirmationRequest;
      timeoutMs?: number;
    }
  | {
      type: typeof TARGET_CONFIRMATION_MESSAGE_TYPE;
      action: "clear_target_overlay";
    };

export type TargetConfirmationRuntimeResponse =
  | {
      ok: true;
      candidates?: PageTargetCandidate[];
      selectedCandidateId?: string;
      selectedTarget?: PageTargetCandidate;
      cancelled?: boolean;
    }
  | {
      ok: false;
      error: string;
    };

export type TargetPreflightDecision =
  | {
      kind: "skip";
      reason: string;
    }
  | {
      kind: "none";
      reason: string;
    }
  | {
      kind: "selected";
      selectedTarget: ActivePageSelectedTarget;
      reason: string;
    }
  | {
      kind: "confirm";
      request: TargetConfirmationRequest;
    };

const targetDependentPatterns = [
  /\bis\s+this\s+pricing\s+good\b/i,
  /\bis\s+this\s+good\s+pricing\b/i,
  /\bis\s+this\s+(?:a\s+)?good\s+price\b/i,
  /\bis\s+this\s+(?:a\s+)?good\s+deal\b/i,
  /\bshould\s+i\s+buy\s+this\b/i,
  /\bis\s+this\s+(?:worth\s+it|expensive)\b/i,
  /\bcan\s+i\s+get\s+this\s+cheaper\s+elsewhere\b/i,
  /\bcompare\s+this\s+with\s+(?:other\s+)?options\b/i,
  /\bis\s+this\s+plan\s+good\b/i,
  /\bis\s+this\s+product\s+good\b/i,
  /\bis\s+this\s+(?:plan|product|tool|page)\s+a\s+good\s+choice\b/i
];

export function isTargetDependentActivePageResearchPrompt(prompt: string): boolean {
  const normalized = prompt.replace(/\s+/g, " ").trim();
  return targetDependentPatterns.some((pattern) => pattern.test(normalized));
}

export function decideTargetConfirmation(
  userPrompt: string,
  candidates: PageTargetCandidate[]
): TargetPreflightDecision {
  if (!isTargetDependentActivePageResearchPrompt(userPrompt)) {
    return {
      kind: "skip",
      reason: "Prompt does not ask a target-dependent active-page judgment question."
    };
  }

  const plausible = dedupeTargetCandidates(candidates)
    .filter((candidate) => candidate.confidence !== "low" && hasUsableTargetText(candidate))
    .slice(0, 8);

  if (plausible.length === 0) {
    return {
      kind: "none",
      reason: "No visible target candidates were detected."
    };
  }

  return {
    kind: "confirm",
    request: buildTargetConfirmationRequest(plausible)
  };
}

export function buildTargetConfirmationRequest(candidates: PageTargetCandidate[]): TargetConfirmationRequest {
  const sorted = dedupeTargetCandidates(candidates).slice(0, 8);
  const guessedCandidate = sorted.find((candidate) => candidate.confidence === "high") ?? sorted[0];
  const hasMultipleCandidates = sorted.length > 1;
  return {
    prompt: hasMultipleCandidates
      ? "I found multiple prices/products on this page. Which one should I check?"
      : "I found this price/product on the page. Select it to check that target, or cancel.",
    candidates: sorted,
    guessedCandidateId: guessedCandidate?.id,
    reason: hasMultipleCandidates
      ? "Multiple plausible visible targets were found on the active page."
      : "One plausible visible target was found on the active page and needs explicit confirmation."
  };
}

export type TargetReplyResolution =
  | {
      status: "selected";
      candidate: ActivePageSelectedTarget;
    }
  | {
      status: "cancelled";
    }
  | {
      status: "ambiguous";
      prompt: string;
    };

export function resolveTargetConfirmationReply(
  reply: string,
  request: TargetConfirmationRequest
): TargetReplyResolution {
  const normalized = reply.toLowerCase().replace(/\s+/g, " ").trim();
  if (!normalized) {
    return {
      status: "ambiguous",
      prompt: "Which highlighted item should I check?"
    };
  }

  if (/^(cancel|stop|never mind|nevermind|abort|no thanks)$/i.test(normalized)) {
    return { status: "cancelled" };
  }

  if (request.candidates.length === 0) {
    if (/^(yes|yep|yeah|correct|that one|use that)$/i.test(normalized)) {
      return {
        status: "ambiguous",
        prompt: "Which product or price should I check?"
      };
    }
    return {
      status: "selected",
      candidate: {
        kind: "unknown",
        text: compactText(reply.trim(), 220)
      }
    };
  }

  if (/^(yes|yep|yeah|correct|that one|the guessed one|use that)$/i.test(normalized)) {
    const guessed = request.candidates.find((candidate) => candidate.id === request.guessedCandidateId);
    if (guessed) {
      return {
        status: "selected",
        candidate: compactSelectedTarget(guessed)
      };
    }
  }

  const ordinalMatch = normalized.match(/\b(first|second|third|fourth|fifth|sixth|seventh|eighth|1st|2nd|3rd|4th|5th|6th|7th|8th|#?\d)\b/);
  if (ordinalMatch) {
    const index = ordinalToIndex(ordinalMatch[1] ?? "");
    const candidate = typeof index === "number" && Number.isInteger(index) ? request.candidates[index] : undefined;
    if (candidate) {
      return {
        status: "selected",
        candidate: compactSelectedTarget(candidate)
      };
    }
  }

  const matches = request.candidates.filter((candidate) => candidateMatchesReply(candidate, normalized));
  if (matches.length === 1) {
    return {
      status: "selected",
      candidate: compactSelectedTarget(matches[0])
    };
  }

  return {
    status: "ambiguous",
    prompt: matches.length > 1 ? "I found more than one match. Which price or item should I check?" : "I could not match that to a highlighted item. Which one should I check?"
  };
}

export function compactSelectedTarget(candidate: PageTargetCandidate): ActivePageSelectedTarget {
  return {
    kind: candidate.kind,
    title: compactOptional(candidate.title, 100),
    price: compactOptional(candidate.price, 40),
    url: compactOptional(candidate.url, 220),
    text: compactText(candidate.title ?? candidate.label ?? candidate.nearbyText ?? candidate.text, 220)
  };
}

export function formatCandidateForPrompt(candidate: PageTargetCandidate | ActivePageSelectedTarget): string {
  const fallbackText = "label" in candidate ? candidate.label : candidate.text;
  return [candidate.price, candidate.title ?? fallbackText]
    .filter(Boolean)
    .join(" - ")
    .replace(/\s+/g, " ")
    .trim();
}

function hasUsableTargetText(candidate: PageTargetCandidate): boolean {
  return Boolean(candidate.price || candidate.title || candidate.label || candidate.nearbyText);
}

function dedupeTargetCandidates(candidates: PageTargetCandidate[]): PageTargetCandidate[] {
  const seen = new Set<string>();
  const deduped: PageTargetCandidate[] = [];

  for (const candidate of candidates) {
    const key = [
      candidate.price?.toLowerCase() ?? "",
      (candidate.title ?? candidate.label).toLowerCase().replace(/\W+/g, " ").trim(),
      Math.round(candidate.boundingBox.x / 8),
      Math.round(candidate.boundingBox.y / 8)
    ].join("|");
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    deduped.push(candidate);
  }

  return deduped.sort((left, right) => {
    const confidenceDiff = confidenceScore(right.confidence) - confidenceScore(left.confidence);
    if (confidenceDiff !== 0) {
      return confidenceDiff;
    }
    return left.boundingBox.y - right.boundingBox.y || left.boundingBox.x - right.boundingBox.x;
  });
}

function confidenceScore(confidence: PageTargetCandidate["confidence"]): number {
  if (confidence === "high") {
    return 3;
  }
  if (confidence === "medium") {
    return 2;
  }
  return 1;
}

function ordinalToIndex(value: string): number | undefined {
  const ordinals: Record<string, number> = {
    first: 0,
    "1": 0,
    "1st": 0,
    "#1": 0,
    second: 1,
    "2": 1,
    "2nd": 1,
    "#2": 1,
    third: 2,
    "3": 2,
    "3rd": 2,
    "#3": 2,
    fourth: 3,
    "4": 3,
    "4th": 3,
    "#4": 3,
    fifth: 4,
    "5": 4,
    "5th": 4,
    "#5": 4,
    sixth: 5,
    "6": 5,
    "6th": 5,
    "#6": 5,
    seventh: 6,
    "7": 6,
    "7th": 6,
    "#7": 6,
    eighth: 7,
    "8": 7,
    "8th": 7,
    "#8": 7
  };
  return ordinals[value];
}

function candidateMatchesReply(candidate: PageTargetCandidate, normalizedReply: string): boolean {
  const searchable = [
    candidate.price,
    candidate.title,
    candidate.label,
    candidate.nearbyText,
    candidate.url
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .replace(/\s+/g, " ");

  const price = candidate.price?.toLowerCase().replace(/\s+/g, "");
  const replyPrice = normalizedReply.match(/[$€£]\s?\d[\d,.]*/)?.[0]?.replace(/\s+/g, "");
  if (price && replyPrice && price.includes(replyPrice)) {
    return true;
  }

  const words = normalizedReply
    .split(/[^a-z0-9$€£.]+/)
    .map((word) => word.trim())
    .filter((word) => word.length >= 3 && !/^(the|one|item|price|plan|product|that|this)$/i.test(word));

  return words.length > 0 && words.every((word) => searchable.includes(word));
}

function compactOptional(value: string | undefined, maxChars: number): string | undefined {
  return value ? compactText(value, maxChars) : undefined;
}

function compactText(value: string, maxChars: number): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized.length <= maxChars ? normalized : normalized.slice(0, maxChars).trim();
}
