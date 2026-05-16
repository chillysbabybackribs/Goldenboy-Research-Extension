import { buildCompactResearchContext } from "../aiResearchMap";
import type { BrowserSearchResultCandidate, BrowserToolEvidence, SourceCandidateType } from "../browserTools";

export type EvidenceStatus = "none" | "candidates_only" | "thin" | "partial" | "sufficient" | "failed";

export type SynthesisEvidencePacket = {
  summary: {
    extractedSourceCount: number;
    searchCandidateCount: number;
    failedExtractionCount: number;
    evidenceStatus: EvidenceStatus;
    payloadStats: {
      rawEvidenceChars: number;
      compactEvidenceChars: number;
      extractedTextChars: number;
    };
  };
  extractedSources: Array<{
    evidenceType: "extracted_page";
    researchPass?: "first" | "second";
    originSearchQuery?: string;
    title?: string;
    url?: string;
    domain?: string;
    sourceFamily?: string;
    trustType?: string;
    freshnessNeed?: string;
    retrievedAt?: string;
    canonicalUrl?: string;
    publishedDate?: string;
    modifiedDate?: string;
    author?: string;
    siteName?: string;
    textChars?: number;
    sourceType: string;
    sourceClassification?: BrowserToolEvidence["sourceClassification"];
    contentType?: BrowserToolEvidence["contentType"];
    extractionConfidence?: BrowserToolEvidence["extractionConfidence"];
    contribution: string;
    relevantExcerpts: string[];
    keySignals: string[];
    compactNote: string;
    caveats?: string[];
  }>;
  searchCandidates?: Array<{
    researchPass?: "first" | "second";
    originSearchQuery?: string;
    title: string;
    url: string;
    domain?: string;
    sourceFamily?: string;
    trustType?: string;
    freshnessNeed?: string;
    sourceClassification?: BrowserToolEvidence["sourceClassification"];
    snippet?: string;
    rank?: number;
    evidenceType: "search_candidate_only";
  }>;
  failures?: Array<{
    evidenceType: "failed_extraction";
    researchPass?: "first" | "second";
    originSearchQuery?: string;
    url?: string;
    domain?: string;
    sourceFamily?: string;
    stage?: string;
    reason?: string;
    error?: string;
  }>;
};

const MAX_EXTRACTED_SOURCES = 6;
const MAX_EXCERPTS_PER_SOURCE = 6;
const MIN_EXCERPTS_FOR_STRONG_SOURCE = 3;
const MAX_EXCERPT_CHARS = 320;
const MAX_SEARCH_CANDIDATES = 8;
const FIELD_INTELLIGENCE_MAX_SEARCH_CANDIDATES = 10;
const MAX_FAILURES = 8;
const MIN_QUERY_TOKEN_LENGTH = 3;

export function buildSynthesisEvidencePacket(evidence: BrowserToolEvidence[], userPrompt: string): SynthesisEvidencePacket {
  const rawEvidenceChars = JSON.stringify({ evidence }).length;
  const extractedEvidence = evidence.filter(
    (entry) => entry.toolName === "browser_extract_page" && entry.ok && typeof entry.text === "string" && entry.text.trim().length > 0
  );
  const successfulExtractionUrls = new Set(
    extractedEvidence
      .map((entry) => normalizeUrl(entry.url ?? entry.finalUrl ?? entry.selectedUrl ?? ""))
      .filter((url): url is string => Boolean(url))
  );
  const failedExtractionEvidence = evidence.filter(
    (entry) =>
      !entry.ok &&
      (entry.toolName === "browser_extract_page" ||
        entry.toolName === "browser_wait_for_page_ready" ||
        entry.stage === "extract" ||
        entry.stage === "ready") &&
      !successfulExtractionUrls.has(normalizeUrl(entry.url ?? entry.finalUrl ?? entry.selectedUrl ?? "") ?? "")
  );
  const extractedTextChars = extractedEvidence.reduce((total, entry) => total + (entry.text?.length ?? 0), 0);
  const queryTerms = buildQueryTerms(userPrompt);
  const selectedUrls = collectSelectedUrls(evidence);
  const extractedSources = dedupeByUrl(extractedEvidence)
    .slice(0, MAX_EXTRACTED_SOURCES)
    .map((entry) => buildExtractedSource(entry, queryTerms));
  const searchCandidates = selectCompactSearchCandidates(evidence, selectedUrls, userPrompt);
  const failures = failedExtractionEvidence.slice(0, MAX_FAILURES).map((entry) => ({
    evidenceType: "failed_extraction" as const,
    researchPass: entry.researchPass,
    originSearchQuery: entry.originSearchQuery ?? entry.searchQuery,
    url: entry.url ?? entry.finalUrl ?? entry.selectedUrl,
    domain: inferDomain(entry.url ?? entry.finalUrl ?? entry.selectedUrl),
    sourceFamily: entry.sourceFamily,
    stage: entry.stage,
    reason: compactText(entry.reason ?? entry.summary, 180),
    error: compactText(entry.error, 180)
  }));
  const packetWithoutStats: SynthesisEvidencePacket = {
    summary: {
      extractedSourceCount: extractedSources.length,
      searchCandidateCount: searchCandidates.length,
      failedExtractionCount: failedExtractionEvidence.length,
      evidenceStatus: computeEvidenceStatus({
        extractedSources,
        searchCandidateCount: searchCandidates.length,
        failedExtractionCount: failedExtractionEvidence.length
      }),
      payloadStats: {
        rawEvidenceChars,
        compactEvidenceChars: 0,
        extractedTextChars
      }
    },
    extractedSources,
    searchCandidates: searchCandidates.length > 0 ? searchCandidates : undefined,
    failures: failures.length > 0 ? failures : undefined
  };
  const compactEvidenceChars = JSON.stringify(packetWithoutStats).length;

  return {
    ...packetWithoutStats,
    summary: {
      ...packetWithoutStats.summary,
      payloadStats: {
        ...packetWithoutStats.summary.payloadStats,
        compactEvidenceChars
      }
    }
  };
}

function buildExtractedSource(entry: BrowserToolEvidence, queryTerms: Set<string>) {
  const text = entry.text ?? "";
  const sourceTypeCode = inferSourceTypeCode(entry);
  const sourceType = displaySourceType(sourceTypeCode);
  const relevantExcerpts = selectRelevantExcerpts(entry, queryTerms);
  const keySignals = relevantExcerpts.slice(0, 4).map((excerpt) => buildKeySignal(sourceTypeCode, excerpt));
  const caveats = buildCaveats(entry, sourceTypeCode, relevantExcerpts);
  const metadataDate = entry.metadata?.publishedDate ?? entry.metadata?.modifiedDate;
  const contribution = buildContribution(sourceTypeCode, relevantExcerpts);
  const compactNote = buildCompactNote(keySignals, caveats);

  return {
    evidenceType: "extracted_page" as const,
    researchPass: entry.researchPass,
    originSearchQuery: entry.originSearchQuery ?? entry.searchQuery,
    title: entry.title,
    url: entry.url ?? entry.finalUrl ?? entry.selectedUrl,
    domain: inferDomain(entry.url ?? entry.finalUrl ?? entry.selectedUrl),
    sourceFamily: entry.sourceFamily,
    trustType: entry.trustType ?? inferTrustType(entry.sourceFamily),
    freshnessNeed: entry.freshnessNeed ?? inferFreshnessNeed(entry.sourceFamily),
    retrievedAt: metadataDate ?? inferDate(text),
    canonicalUrl: entry.metadata?.canonicalUrl,
    publishedDate: entry.metadata?.publishedDate,
    modifiedDate: entry.metadata?.modifiedDate,
    author: entry.metadata?.author,
    siteName: entry.metadata?.siteName,
    textChars: entry.textChars ?? text.length,
    sourceType,
    sourceClassification: entry.sourceClassification,
    contentType: entry.contentType ?? entry.pageStructure?.contentType,
    extractionConfidence: entry.extractionConfidence ?? entry.pageStructure?.extractionConfidence,
    contribution,
    relevantExcerpts,
    keySignals,
    compactNote,
    caveats: caveats.length > 0 ? caveats : undefined
  };
}

function buildCompactNote(keySignals: string[], caveats: string[]): string {
  const candidate = keySignals[0] ?? caveats[0] ?? "Evidence extracted from this page.";
  return compactText(candidate, 180) ?? candidate;
}

function selectRelevantExcerpts(entry: BrowserToolEvidence, queryTerms: Set<string>): string[] {
  const sectionExcerpts = selectMatchedSectionExcerpts(entry.matchedSections);
  if (sectionExcerpts.length > 0) {
    return sectionExcerpts;
  }

  const text = entry.text ?? "";
  const scored = splitIntoEvidenceUnits(text)
    .map((unit, index) => ({
      unit: compactText(unit, MAX_EXCERPT_CHARS) ?? "",
      score: scoreEvidenceUnit(unit, queryTerms),
      index
    }))
    .filter((entry) => entry.unit.length >= 40)
    .sort((left, right) => {
      const scoreDiff = right.score - left.score;
      return scoreDiff !== 0 ? scoreDiff : left.index - right.index;
    });
  const selected = scored
    .filter((entry) => entry.score > 0)
    .slice(0, MAX_EXCERPTS_PER_SOURCE)
    .map((entry) => entry.unit);

  return selected.length > 0 ? selected : scored.slice(0, Math.min(3, MAX_EXCERPTS_PER_SOURCE)).map((entry) => entry.unit);
}

function selectMatchedSectionExcerpts(sections: BrowserToolEvidence["matchedSections"]): string[] {
  if (!sections || sections.length === 0) {
    return [];
  }

  return sections
    .filter((section) => section.text.trim().length >= 40)
    .slice(0, MAX_EXCERPTS_PER_SOURCE)
    .map((section) => {
      const headingPrefix = section.heading ? `${section.heading}: ` : "";
      const matchedPrefix = section.matchedTerms.length > 0 ? `[matched: ${section.matchedTerms.slice(0, 5).join(", ")}] ` : "";
      return compactText(`${headingPrefix}${matchedPrefix}${section.text}`, MAX_EXCERPT_CHARS) ?? "";
    })
    .filter(Boolean);
}

function splitIntoEvidenceUnits(text: string): string[] {
  const normalized = normalizeText(text);
  const sentenceUnits = normalized
    .split(/(?<=[.!?])\s+/)
    .map((unit) => unit.trim())
    .filter(Boolean);
  return sentenceUnits.length > 1
    ? sentenceUnits
    : normalized
        .split(/\s{2,}|\n+/)
        .map((unit) => unit.trim())
        .filter(Boolean);
}

function scoreEvidenceUnit(unit: string, queryTerms: Set<string>): number {
  const lower = unit.toLowerCase();
  let score = 0;
  for (const term of queryTerms) {
    if (lower.includes(term)) {
      score += 3;
    }
  }
  if (/\b(ai|agent|automation|workflow|alternative|pricing|cost|integration|feature|editing|publishing|growth|retention|hook|analysis|strategy)\b/i.test(unit)) {
    score += 2;
  }
  if (/\b(minutes?|seconds?|cost|price|difficult|hard|easy|better|worse|moving|switching)\b/i.test(unit)) {
    score += 2;
  }
  if (/\b(cookie|privacy|subscribe|newsletter|sign in|log in|footer|copyright)\b/i.test(unit)) {
    score -= 8;
  }
  return score;
}

function buildKeySignal(sourceType: SourceCandidateType, excerpt: string): string {
  switch (sourceType) {
    case "community_discussion":
      return `Practitioner signal: ${excerpt}`;
    case "marketplace_review":
      return `Marketplace review signal: ${excerpt}`;
    case "independent_review":
      return `Independent reviewer signal: ${excerpt}`;
    case "vendor_comparison":
    case "vendor_blog":
      return `Vendor perspective: ${excerpt}`;
    case "independent_comparison":
      return `Independent comparison signal: ${excerpt}`;
    case "official_docs":
      return `Official documentation: ${excerpt}`;
    case "documentation":
      return `Documentation evidence: ${excerpt}`;
    case "official_product":
      return `Official product evidence: ${excerpt}`;
    case "technical_blog":
      return `Technical analysis: ${excerpt}`;
    case "github":
      return `GitHub implementation signal: ${excerpt}`;
    case "news":
      return `News context: ${excerpt}`;
    default:
      return `Extracted signal: ${excerpt}`;
  }
}

function buildContribution(sourceType: SourceCandidateType, relevantExcerpts: string[]): string {
  const excerpt = relevantExcerpts[0];

  if (excerpt) {
    switch (sourceType) {
      case "community_discussion":
        return "Practitioner anecdotes and real-world friction or workflow signal.";
      case "marketplace_review":
        return "Aggregated review signal about satisfaction, complaints, or adoption.";
      case "independent_review":
        return "Independent reviewer perspective on strengths, weaknesses, or switching reasons.";
      case "vendor_comparison":
      case "vendor_blog":
        return "Vendor-authored claims about alternatives, workflows, or tradeoffs.";
      case "independent_comparison":
        return "Independent comparison framing of tools, tradeoffs, or category movement.";
      case "official_docs":
        return "Official reference details about documented product behavior or limitations.";
      case "documentation":
        return "Reference/help documentation about product behavior or setup.";
      case "official_product":
        return "Official product positioning, features, or packaging details.";
      case "technical_blog":
        return "Practical analysis or implementation guidance from a technical article.";
      case "github":
        return "Implementation issues, maintainer discussion, or repository-level evidence.";
      case "news":
        return "Recent announcement or market context.";
      default:
        return compactText(excerpt, 140) ?? "Relevant extracted evidence.";
    }
  }

  return "Relevant extracted evidence.";
}

function selectCompactSearchCandidates(
  evidence: BrowserToolEvidence[],
  selectedUrls: Set<string>,
  userPrompt: string
) {
  const isFieldIntelligence = buildCompactResearchContext(userPrompt).matchedProcesses.some(
    (process) => process.id === "field_intelligence"
  );
  const maxSearchCandidates = isFieldIntelligence ? FIELD_INTELLIGENCE_MAX_SEARCH_CANDIDATES : MAX_SEARCH_CANDIDATES;
  const allCandidates = evidence
    .filter((entry) => entry.toolName === "browser_search")
    .flatMap((entry) => (entry.searchResults ?? []).map((candidate) => ({ candidate, entry })));
  const selected: Array<{ candidate: BrowserSearchResultCandidate; entry: BrowserToolEvidence }> = [];
  const seen = new Set<string>();

  for (const { candidate, entry } of allCandidates) {
    const normalized = normalizeUrl(candidate.url);
    if (normalized && selectedUrls.has(normalized) && !seen.has(normalized)) {
      selected.push({ candidate, entry });
      seen.add(normalized);
    }
  }

  const runtimeSelectedCandidates = allCandidates
    .filter(({ candidate }) => candidate.selectedForExtraction)
    .sort((left, right) => {
      const selectionRankDiff =
        (left.candidate.selectionRank ?? Number.MAX_SAFE_INTEGER) -
        (right.candidate.selectionRank ?? Number.MAX_SAFE_INTEGER);
      if (selectionRankDiff !== 0) {
        return selectionRankDiff;
      }

      const selectionScoreDiff =
        (right.candidate.selectionScore ?? Number.NEGATIVE_INFINITY) -
        (left.candidate.selectionScore ?? Number.NEGATIVE_INFINITY);
      if (selectionScoreDiff !== 0) {
        return selectionScoreDiff;
      }

      return left.candidate.rank - right.candidate.rank;
    });

  for (const { candidate, entry } of runtimeSelectedCandidates) {
    if (selected.length >= maxSearchCandidates) {
      break;
    }
    const normalized = normalizeUrl(candidate.url);
    const key = normalized ?? candidate.url;
    if (!seen.has(key)) {
      selected.push({ candidate, entry });
      seen.add(key);
    }
  }

  const remainingCandidates = allCandidates
    .filter(({ candidate }) => {
      const normalized = normalizeUrl(candidate.url);
      const key = normalized ?? candidate.url;
      return !seen.has(key);
    })
    .sort((left, right) => {
      const scoreDiff = searchCandidateDiscoveryScore(right.candidate, isFieldIntelligence) - searchCandidateDiscoveryScore(left.candidate, isFieldIntelligence);
      if (scoreDiff !== 0) {
        return scoreDiff;
      }
      const selectionScoreDiff = (right.candidate.selectionScore ?? Number.NEGATIVE_INFINITY) - (left.candidate.selectionScore ?? Number.NEGATIVE_INFINITY);
      if (selectionScoreDiff !== 0) {
        return selectionScoreDiff;
      }
      return left.candidate.rank - right.candidate.rank;
    });

  for (const { candidate, entry } of remainingCandidates) {
    if (selected.length >= maxSearchCandidates) {
      break;
    }
    const normalized = normalizeUrl(candidate.url);
    const key = normalized ?? candidate.url;
    if (!seen.has(key)) {
      selected.push({ candidate, entry });
      seen.add(key);
    }
  }

  return selected.slice(0, maxSearchCandidates).map(({ candidate, entry }) => ({
    researchPass: entry.researchPass,
    originSearchQuery: entry.searchQuery ?? entry.originSearchQuery,
    title: candidate.title,
    url: candidate.url,
    domain: candidate.domain ?? inferDomain(candidate.url),
    sourceFamily: candidate.sourceFamily,
    trustType: candidate.trustType,
    freshnessNeed: candidate.freshnessNeed,
    sourceClassification: candidate.sourceClassification,
    snippet: compactText(candidate.snippet, 220),
    rank: candidate.rank,
    evidenceType: "search_candidate_only" as const
  }));
}

function searchCandidateDiscoveryScore(candidate: BrowserSearchResultCandidate, isFieldIntelligence: boolean): number {
  const sourceType = candidate.sourceClassification?.sourceType;
  if (!sourceType) {
    return 0;
  }

  if (isFieldIntelligence) {
    switch (sourceType) {
      case "independent_review":
        return 26;
      case "marketplace_review":
        return 24;
      case "independent_comparison":
        return 22;
      case "vendor_comparison":
      case "vendor_blog":
        return 18;
      case "official_product":
        return 14;
      case "community_discussion":
      case "github":
        return 12;
      case "technical_blog":
        return 10;
      case "official_docs":
      case "documentation":
        return 8;
      case "news":
        return 6;
      default:
        return 0;
    }
  }

  switch (sourceType) {
    case "official_docs":
    case "documentation":
      return 10;
    case "official_product":
      return 8;
    case "technical_blog":
      return 6;
    case "independent_review":
    case "independent_comparison":
      return 5;
    case "community_discussion":
    case "github":
      return 4;
    default:
      return 0;
  }
}

function computeEvidenceStatus(input: {
  extractedSources: Array<{ relevantExcerpts: string[]; textChars?: number }>;
  searchCandidateCount: number;
  failedExtractionCount: number;
}): EvidenceStatus {
  if (input.extractedSources.length === 0 && input.searchCandidateCount === 0 && input.failedExtractionCount > 0) {
    return "failed";
  }
  if (input.extractedSources.length === 0 && input.searchCandidateCount > 0) {
    return "candidates_only";
  }
  if (input.extractedSources.length === 0) {
    return "none";
  }

  const usefulSources = input.extractedSources.filter(
    (source) => source.relevantExcerpts.length >= MIN_EXCERPTS_FOR_STRONG_SOURCE || (source.textChars ?? 0) >= 1200
  );
  if (usefulSources.length >= 2) {
    return "sufficient";
  }
  if (usefulSources.length === 1) {
    return input.failedExtractionCount > 0 || input.searchCandidateCount > input.extractedSources.length
      ? "partial"
      : "sufficient";
  }
  return "thin";
}

function collectSelectedUrls(evidence: BrowserToolEvidence[]): Set<string> {
  return new Set(
    evidence
      .filter((entry) => entry.stage === "open" || entry.stage === "navigate" || entry.stage === "extract")
      .flatMap((entry) => [entry.selectedUrl, entry.url, entry.finalUrl])
      .filter((url): url is string => Boolean(url))
      .map((url) => normalizeUrl(url) ?? url)
  );
}

function dedupeByUrl(entries: BrowserToolEvidence[]): BrowserToolEvidence[] {
  const seen = new Set<string>();
  const deduped: BrowserToolEvidence[] = [];
  for (const entry of entries) {
    const url = normalizeUrl(entry.url ?? entry.finalUrl ?? entry.selectedUrl ?? "");
    const key = url ?? `${entry.title ?? ""}:${entry.textChars ?? 0}`;
    if (!seen.has(key)) {
      deduped.push(entry);
      seen.add(key);
    }
  }
  return deduped;
}

function buildQueryTerms(userPrompt: string): Set<string> {
  const context = buildCompactResearchContext(userPrompt);
  return new Set(
    [
      ...userPrompt.toLowerCase().split(/[^a-z0-9+#.-]+/),
      ...context.matchedProcesses.flatMap((process) => process.requiredEvidence),
      ...context.sourceFamilies.flatMap((family) => family.queryHints)
    ]
      .map((term) => term.toLowerCase().trim())
      .filter((term) => term.length >= MIN_QUERY_TOKEN_LENGTH)
      .slice(0, 80)
  );
}

function buildCaveats(entry: BrowserToolEvidence, sourceType: SourceCandidateType, relevantExcerpts: string[]): string[] {
  const caveats: string[] = [];
  const blockers = entry.detectedBlockers ?? entry.pageStructure?.detectedBlockers ?? [];
  const confidence = entry.extractionConfidence ?? entry.pageStructure?.extractionConfidence;

  if (sourceType === "community_discussion" || sourceType === "github") {
    caveats.push("Anecdotal practitioner signal; not verified as a universal fact.");
  }
  if (sourceType === "marketplace_review" || sourceType === "independent_review") {
    caveats.push("Review signal; individual experiences and ratings may not generalize.");
  }
  if (sourceType === "vendor_comparison" || sourceType === "vendor_blog") {
    caveats.push("Vendor perspective; claims should be treated as self-interested unless corroborated.");
  }
  if (sourceType === "independent_comparison") {
    caveats.push("Comparison framing reflects the author's methodology and selection criteria.");
  }
  if (relevantExcerpts.length < MIN_EXCERPTS_FOR_STRONG_SOURCE) {
    caveats.push("Limited relevant excerpts from this source.");
  }
  if (entry.fallbackUsed) {
    caveats.push("Targeted section extraction fell back to broad page text.");
  }
  if (confidence === "low") {
    caveats.push("Low extraction confidence.");
  }
  if (blockers.length > 0) {
    caveats.push(`Detected page blockers: ${blockers.slice(0, 3).join(", ")}.`);
  }
  if (!entry.ok) {
    caveats.push("Extraction did not complete successfully.");
  }
  return caveats;
}

function inferSourceTypeCode(entry: BrowserToolEvidence): SourceCandidateType {
  if (entry.sourceClassification?.sourceType) {
    return entry.sourceClassification.sourceType;
  }

  const url = entry.url ?? entry.finalUrl ?? entry.selectedUrl ?? "";
  const domain = inferDomain(url).toLowerCase();
  const title = (entry.title ?? "").toLowerCase();
  const sourceFamily = entry.sourceFamily ?? "";
  const contentType = entry.contentType ?? entry.pageStructure?.contentType;

  if (sourceFamily.includes("community") || domain.includes("reddit.com") || domain.includes("news.ycombinator.com")) {
    return "community_discussion";
  }
  if (title.includes("review") || domain.includes("producthunt.com") || domain.includes("g2.com") || domain.includes("capterra.com")) {
    return "independent_review";
  }
  if (title.includes(" vs ") || title.includes("alternatives") || title.includes("comparison") || title.includes("best ")) {
    return "independent_comparison";
  }
  if (contentType === "docs" || title.includes("docs") || title.includes("documentation") || domain.startsWith("docs.")) {
    return sourceFamily.includes("official") ? "official_docs" : "documentation";
  }
  if (sourceFamily.includes("official") || contentType === "marketing") {
    return "official_product";
  }
  if (sourceFamily.includes("technical") || title.includes("technical") || title.includes("architecture")) {
    return "technical_blog";
  }
  if (domain.includes("github.com")) {
    return "github";
  }
  if (sourceFamily.includes("news") || title.includes("news") || domain.includes("techcrunch.com") || domain.includes("theverge.com")) {
    return "news";
  }
  return "unknown";
}

function displaySourceType(sourceType: SourceCandidateType): string {
  switch (sourceType) {
    case "official_product":
      return "official/product";
    case "official_docs":
      return "official docs";
    case "documentation":
      return "documentation";
    case "vendor_comparison":
      return "vendor comparison";
    case "vendor_blog":
      return "vendor blog";
    case "independent_comparison":
      return "independent comparison";
    case "independent_review":
      return "independent review";
    case "community_discussion":
      return "community discussion";
    case "technical_blog":
      return "technical blog";
    case "news":
      return "news";
    case "marketplace_review":
      return "marketplace review";
    case "github":
      return "GitHub";
    default:
      return "unknown";
  }
}

function inferTrustType(sourceFamily?: string): string | undefined {
  if (!sourceFamily) {
    return undefined;
  }
  if (sourceFamily.includes("community")) {
    return "community_signal";
  }
  if (sourceFamily.includes("official")) {
    return "primary";
  }
  if (sourceFamily.includes("technical")) {
    return "expert_analysis";
  }
  if (sourceFamily.includes("news")) {
    return "news_context";
  }
  return undefined;
}

function inferFreshnessNeed(sourceFamily?: string): string | undefined {
  if (!sourceFamily) {
    return undefined;
  }
  if (sourceFamily.includes("official") || sourceFamily.includes("news")) {
    return "high";
  }
  if (sourceFamily.includes("community") || sourceFamily.includes("technical")) {
    return "medium";
  }
  return undefined;
}

function inferDomain(rawUrl?: string): string {
  if (!rawUrl) {
    return "";
  }
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

function normalizeUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    const path = parsed.pathname.endsWith("/") ? parsed.pathname.slice(0, -1) : parsed.pathname;
    return `${parsed.protocol}//${host}${path}${parsed.search}`;
  } catch {
    return null;
  }
}

function inferDate(text: string): string | undefined {
  const dateMatch = text.match(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}\b/i);
  if (dateMatch) {
    return dateMatch[0];
  }
  const isoMatch = text.match(/\b20\d{2}-\d{2}-\d{2}\b/);
  if (isoMatch) {
    return isoMatch[0];
  }
  const yearMatch = text.match(/\b20\d{2}\b/);
  return yearMatch?.[0];
}

function compactText(text: string | undefined, maxChars: number): string | undefined {
  if (!text) {
    return undefined;
  }
  const normalized = normalizeText(text);
  return normalized.length <= maxChars ? normalized : `${normalized.slice(0, maxChars - 1).trim()}…`;
}

function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
