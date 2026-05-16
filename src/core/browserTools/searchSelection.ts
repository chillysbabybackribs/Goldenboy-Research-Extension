import { getAllSourceFamilies } from "../aiResearchMap/index";
import type { CompactResearchContext } from "../aiResearchMap/compactResearchContext";
import type { BrowserSearchResultCandidate, SourceCandidateType } from "./types";
import { classifySourceCandidate } from "./sourceClassification";

export type SearchResultSelection = {
  maxCandidatesPerSourceFamily: number;
  maxCandidatesTotal: number;
};

export const DEFAULT_SEARCH_SELECTION: SearchResultSelection = {
  maxCandidatesPerSourceFamily: 2,
  maxCandidatesTotal: 5
};

const FIELD_INTELLIGENCE_MIN_CANDIDATES = 6;

export type ScoredSearchResult = {
  result: BrowserSearchResultCandidate;
  score: number;
  matchingSourceFamilies: string[];
};

type FieldIntelligenceBucket = "practitioner" | "independent" | "vendor" | "practical";

const vendorLikeSourceTypes = new Set<SourceCandidateType>([
  "official_product",
  "official_docs",
  "documentation",
  "vendor_comparison",
  "vendor_blog"
]);

export function normalizeSearchUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (!/^https?:$/i.test(parsed.protocol)) {
      return null;
    }

    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    const path = parsed.pathname.endsWith("/") ? parsed.pathname.slice(0, -1) : parsed.pathname;
    return `${parsed.protocol}//${host}${path}${parsed.search}`;
  } catch {
    return null;
  }
}

export function attachSourceMetadata(
  candidate: BrowserSearchResultCandidate,
  context: CompactResearchContext
): BrowserSearchResultCandidate {
  const normalizedUrl = normalizeSearchUrl(candidate.url);
  if (!normalizedUrl) {
    return candidate;
  }

  const host = new URL(normalizedUrl).hostname.toLowerCase();
  const domain = host.replace(/^www\./i, "");
  if (candidate.sourceFamily) {
    const sourceClassification = classifySourceCandidate({
      title: candidate.title,
      url: normalizedUrl,
      snippet: candidate.snippet,
      sourceFamily: candidate.sourceFamily
    });
    return {
      ...candidate,
      url: normalizedUrl,
      domain,
      sourceFamily: candidate.sourceFamily,
      trustType: candidate.trustType,
      freshnessNeed: candidate.freshnessNeed,
      sourceClassification
    };
  }

  const matchingFamilies = getSourceFamiliesForDomain(domain, context);

  if (matchingFamilies.length === 0) {
    const sourceClassification = classifySourceCandidate({
      title: candidate.title,
      url: normalizedUrl,
      snippet: candidate.snippet
    });
    return {
      ...candidate,
      url: normalizedUrl,
      domain,
      sourceClassification
    };
  }

  const prioritized = matchingFamilies.sort((left, right) => {
    const leftPriority = context.sourceFamilies.some((family) => family.id === left.id) ? 0 : 1;
    const rightPriority = context.sourceFamilies.some((family) => family.id === right.id) ? 0 : 1;

    if (leftPriority !== rightPriority) {
      return leftPriority - rightPriority;
    }

    return right.trustType === "primary" && left.trustType !== "primary"
      ? 1
      : left.trustType === "primary" && right.trustType !== "primary"
        ? -1
        : left.id.localeCompare(right.id);
  });

  const best = prioritized[0];

  const sourceClassification = classifySourceCandidate({
    title: candidate.title,
    url: normalizedUrl,
    snippet: candidate.snippet,
    sourceFamily: best.id
  });

  return {
    ...candidate,
    url: normalizedUrl,
    domain,
    sourceFamily: best.id,
    trustType: best.trustType,
    freshnessNeed: best.freshnessNeed,
    sourceClassification
  };
}

function getSourceFamiliesForDomain(domain: string, context: CompactResearchContext) {
  const domainMatches = getAllSourceFamilies().filter((sourceFamily) => {
    return sourceFamily.exampleDomains.some((exampleDomain) => {
      const normalizedExample = exampleDomain
        .replace(/^https?:\/\//i, "")
        .replace(/^www\./i, "")
        .toLowerCase()
        .split("/")[0] ?? "";
      const hasTld = normalizedExample.includes(".");

      if (!hasTld) {
        return false;
      }

      return domain === normalizedExample || domain.endsWith(`.${normalizedExample}`);
    });
  });

  if (domainMatches.length > 0 || context.sourceFamilies.length === 0) {
    return domainMatches;
  }
  return [];
}

function queryHintBoost(
  candidate: BrowserSearchResultCandidate,
  familyHintMap: Map<string, string[]>,
  sourceFamilyId: string | undefined
): number {
  const normalizedTitle = candidate.title.toLowerCase();
  const normalizedSnippet = candidate.snippet?.toLowerCase() ?? "";
  const hints = sourceFamilyId ? familyHintMap.get(sourceFamilyId) ?? [] : [];
  const matchedHints = hints.filter((hint) => {
    const normalizedHint = hint.toLowerCase();
    return normalizedTitle.includes(normalizedHint) || normalizedSnippet.includes(normalizedHint);
  }).length;

  return matchedHints > 0 ? Math.min(8, matchedHints * 3) : 0;
}

function sourceFamilyTrustBoost(familyId: string | undefined, context: CompactResearchContext): number {
  if (!familyId) {
    return 0;
  }

  const sourceFamily = context.sourceFamilies.find((candidateFamily) => candidateFamily.id === familyId);
  if (!sourceFamily) {
    return 0;
  }

  switch (sourceFamily.trustType) {
    case "primary":
      return 30;
    case "implementation_reality":
      return 24;
    case "community_signal":
      return 14;
    case "independent_measurement":
      return 18;
    case "expert_analysis":
      return 10;
    case "news_context":
      return 8;
    default:
      return 0;
  }
}

function freshnessBoost(candidate: BrowserSearchResultCandidate): number {
  if (!candidate.freshnessNeed) {
    return 0;
  }

  switch (candidate.freshnessNeed) {
    case "very_high":
      return 22;
    case "high":
      return 16;
    case "medium":
      return 10;
    case "low":
      return 5;
    default:
      return 0;
  }
}

function keywordBoost(candidate: BrowserSearchResultCandidate, context: CompactResearchContext): number {
  const haystack = `${candidate.title} ${candidate.snippet ?? ""}`.toLowerCase();
  const tokens = context.sourceFamilies.flatMap((family) => family.queryHints);
  if (!tokens.length) {
    return 0;
  }

  let hits = 0;
  for (const token of tokens.slice(0, 10)) {
    if (haystack.includes(token.toLowerCase())) {
      hits += 1;
    }
  }

  return Math.min(12, hits * 2);
}

export function scoreSearchResultCandidate(
  candidate: BrowserSearchResultCandidate,
  context: CompactResearchContext
): ScoredSearchResult {
  const normalizedTitle = candidate.title.toLowerCase();
  const matchesSourceFamily = context.sourceFamilies.filter((family) => family.id === candidate.sourceFamily);
  const matchedSourceFamilies = matchesSourceFamily.map((family) => family.id);

  const domainPenaltyForMissingFamily = matchedSourceFamilies.length === 0 && context.sourceFamilies.length > 0 ? -18 : 0;
  const baseRankScore = candidate.rank > 0 ? 65 - candidate.rank : 0;
  const familyPriorityScore = matchedSourceFamilies.length > 0 ? 30 : 0;
  const trustScore = sourceFamilyTrustBoost(candidate.sourceFamily, context);
  const freshness = freshnessBoost(candidate);
  const keywordContextScore = keywordBoost(candidate, context);
  const hasNews = normalizedTitle.includes("news") || normalizedTitle.includes("announcement");

  const sourceSpecificBoost = queryHintSourceBoost(candidate, context, matchedSourceFamilies);
  const classificationScore = sourceClassificationBoost(candidate, context);

  const score =
    baseRankScore +
    familyPriorityScore +
    domainPenaltyForMissingFamily +
    trustScore +
    freshness +
    keywordContextScore +
    sourceSpecificBoost +
    classificationScore +
    (hasNews ? 4 : 0);

  return {
    result: candidate,
    score,
    matchingSourceFamilies: matchedSourceFamilies
  };
}

export function rankSearchResultCandidates(
  rawResults: BrowserSearchResultCandidate[],
  context: CompactResearchContext
): ScoredSearchResult[] {
  const dedupeByRank: BrowserSearchResultCandidate[] = [];
  const seenUrls = new Set<string>();
  const seenDomains = new Set<string>();

  for (const rawResult of rawResults) {
    const normalizedUrl = normalizeSearchUrl(rawResult.url);
    if (!normalizedUrl) {
      continue;
    }

    const withMeta = attachSourceMetadata(
      {
        ...rawResult,
        url: normalizedUrl,
        title: rawResult.title || rawResult.url
      },
      context
    );
    const host = new URL(withMeta.url).hostname.replace(/^www\./i, "");
    if (seenUrls.has(withMeta.url) || seenDomains.has(host)) {
      continue;
    }

    dedupeByRank.push(withMeta);
    seenUrls.add(withMeta.url);
    seenDomains.add(host);
  }

  return dedupeByRank
    .map((candidate) => scoreSearchResultCandidate(candidate, context))
    .sort((left, right) => {
      const scoreDiff = right.score - left.score;
      if (scoreDiff !== 0) {
        return scoreDiff;
      }
      return left.result.rank - right.result.rank;
    });
}

function queryHintSourceBoost(
  candidate: BrowserSearchResultCandidate,
  context: CompactResearchContext,
  matchedSourceFamilyIds: string[]
): number {
  const familyHintMap = new Map<string, string[]>();
  for (const family of context.sourceFamilies) {
    familyHintMap.set(family.id, family.queryHints.map((value) => value.toLowerCase()));
  }

  const boosted = matchedSourceFamilyIds.reduce(
    (total, familyId) => total + queryHintBoost(candidate, familyHintMap, familyId),
    0
  );

  return Math.min(12, boosted);
}

function isFieldIntelligenceContext(context: CompactResearchContext): boolean {
  return context.matchedProcesses.some((process) => process.id === "field_intelligence");
}

function sourceClassificationBoost(candidate: BrowserSearchResultCandidate, context: CompactResearchContext): number {
  const sourceType = candidate.sourceClassification?.sourceType;
  if (!sourceType) {
    return 0;
  }

  if (isFieldIntelligenceContext(context)) {
    switch (sourceType) {
      case "community_discussion":
        return 18;
      case "marketplace_review":
        return 24;
      case "independent_review":
        return 22;
      case "independent_comparison":
        return 18;
      case "technical_blog":
        return 12;
      case "github":
        return 10;
      case "documentation":
      case "official_docs":
        return 8;
      case "official_product":
        return 6;
      case "news":
        return 3;
      case "vendor_comparison":
        return -4;
      case "vendor_blog":
        return -6;
      default:
        return 0;
    }
  }

  switch (sourceType) {
    case "official_docs":
    case "documentation":
      return 8;
    case "official_product":
      return 6;
    case "technical_blog":
      return 4;
    case "community_discussion":
    case "github":
      return 3;
    case "vendor_blog":
      return -2;
    case "vendor_comparison":
      return -1;
    default:
      return 0;
  }
}

function getFieldIntelligenceBucket(candidate: BrowserSearchResultCandidate): FieldIntelligenceBucket | undefined {
  const sourceType = candidate.sourceClassification?.sourceType;
  if (!sourceType) {
    return undefined;
  }

  if (sourceType === "community_discussion" || sourceType === "github") {
    return "practitioner";
  }
  if (
    sourceType === "marketplace_review" ||
    sourceType === "independent_review" ||
    sourceType === "independent_comparison"
  ) {
    return "independent";
  }
  if (sourceType === "technical_blog") {
    return "practical";
  }
  if (vendorLikeSourceTypes.has(sourceType)) {
    return "vendor";
  }

  return undefined;
}

function isVendorLikeCandidate(candidate: BrowserSearchResultCandidate): boolean {
  return vendorLikeSourceTypes.has(candidate.sourceClassification?.sourceType ?? "unknown");
}

function effectiveMaxCandidatesTotal(
  context: CompactResearchContext,
  options: SearchResultSelection
): number {
  return isFieldIntelligenceContext(context)
    ? Math.max(options.maxCandidatesTotal, FIELD_INTELLIGENCE_MIN_CANDIDATES)
    : options.maxCandidatesTotal;
}

export function selectSearchResultCandidates(
  rawResults: BrowserSearchResultCandidate[],
  context: CompactResearchContext,
  options: SearchResultSelection = DEFAULT_SEARCH_SELECTION
): BrowserSearchResultCandidate[] {
  const scored = rankSearchResultCandidates(rawResults, context);
  return selectSearchResultCandidatesFromRanked(scored, context, options);
}

export function selectSearchResultCandidatesFromRanked(
  scored: ScoredSearchResult[],
  context: CompactResearchContext,
  options: SearchResultSelection = DEFAULT_SEARCH_SELECTION
): BrowserSearchResultCandidate[] {
  if (isFieldIntelligenceContext(context)) {
    const fieldIntelligenceSelection = selectFieldIntelligenceCandidates(scored, context, options);
    if (fieldIntelligenceSelection.length > 0) {
      return fieldIntelligenceSelection;
    }
  }

  const selected: BrowserSearchResultCandidate[] = [];
  const perFamilyCount = new Map<string, number>();
  const maxCandidatesTotal = effectiveMaxCandidatesTotal(context, options);

  for (const candidate of scored) {
    if (selected.length >= maxCandidatesTotal) {
      break;
    }

    const familyId = candidate.result.sourceFamily;
    if (familyId) {
      const familyCount = perFamilyCount.get(familyId) ?? 0;
      if (familyCount >= options.maxCandidatesPerSourceFamily) {
        continue;
      }

      perFamilyCount.set(familyId, familyCount + 1);
    }

    if (candidate.matchingSourceFamilies.length === 0 && context.sourceFamilies.length > 0 && candidate.result.sourceFamily) {
      continue;
    }

    selected.push(candidate.result);
  }

  if (selected.length > 0) {
    return selected;
  }

  return scored
    .filter((_, index) => index < maxCandidatesTotal)
    .map((entry) => entry.result);
}

function selectFieldIntelligenceCandidates(
  scored: ScoredSearchResult[],
  context: CompactResearchContext,
  options: SearchResultSelection
): BrowserSearchResultCandidate[] {
  const selected: BrowserSearchResultCandidate[] = [];
  const selectedUrls = new Set<string>();
  const perFamilyCount = new Map<string, number>();
  const selectedBuckets = new Set<FieldIntelligenceBucket>();
  const availableNonVendorBuckets = new Set<FieldIntelligenceBucket>();
  const maxCandidatesTotal = effectiveMaxCandidatesTotal(context, options);

  for (const candidate of scored) {
    const bucket = getFieldIntelligenceBucket(candidate.result);
    if (bucket && bucket !== "vendor") {
      availableNonVendorBuckets.add(bucket);
    }
  }

  const vendorCap =
    availableNonVendorBuckets.size >= 2
      ? Math.min(2, maxCandidatesTotal)
      : availableNonVendorBuckets.size === 1
        ? Math.min(2, maxCandidatesTotal)
        : maxCandidatesTotal;

  const canSelect = (entry: ScoredSearchResult): boolean => {
    const normalizedUrl = normalizeSearchUrl(entry.result.url) ?? entry.result.url;
    if (selectedUrls.has(normalizedUrl)) {
      return false;
    }

    const familyId = entry.result.sourceFamily;
    if (familyId) {
      const familyCount = perFamilyCount.get(familyId) ?? 0;
      if (familyCount >= options.maxCandidatesPerSourceFamily) {
        return false;
      }
    }

    if (
      entry.matchingSourceFamilies.length === 0 &&
      context.sourceFamilies.length > 0 &&
      entry.result.sourceFamily &&
      (entry.result.sourceClassification?.sourceType === undefined ||
        entry.result.sourceClassification.sourceType === "unknown")
    ) {
      return false;
    }

    if (isVendorLikeCandidate(entry.result)) {
      const vendorCount = selected.filter(isVendorLikeCandidate).length;
      if (vendorCount >= vendorCap) {
        return false;
      }
    }

    return true;
  };

  const recordSelection = (entry: ScoredSearchResult) => {
    const normalizedUrl = normalizeSearchUrl(entry.result.url) ?? entry.result.url;
    selected.push(entry.result);
    selectedUrls.add(normalizedUrl);

    if (entry.result.sourceFamily) {
      perFamilyCount.set(entry.result.sourceFamily, (perFamilyCount.get(entry.result.sourceFamily) ?? 0) + 1);
    }

    const bucket = getFieldIntelligenceBucket(entry.result);
    if (bucket) {
      selectedBuckets.add(bucket);
    }
  };

  for (const bucket of ["independent", "practitioner", "vendor", "practical"] as const) {
    if (selected.length >= maxCandidatesTotal) {
      break;
    }

    const next = scored.find((entry) => getFieldIntelligenceBucket(entry.result) === bucket && canSelect(entry));
    if (next) {
      recordSelection(next);
    }
  }

  for (const entry of scored) {
    if (selected.length >= maxCandidatesTotal) {
      break;
    }

    if (!canSelect(entry)) {
      continue;
    }

    recordSelection(entry);
  }

  return selected;
}
