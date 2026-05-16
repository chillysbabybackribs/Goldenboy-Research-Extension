import { buildCompactResearchContext } from "../aiResearchMap";
import {
  BROWSER_TOOL_PLAN_VERSION,
  normalizeSearchUrl,
  type BrowserToolEvidence,
  type BrowserToolPlan
} from "../browserTools";
import { buildSynthesisEvidencePacket, type EvidenceStatus } from "./synthesisEvidence";

export type EvidenceGapReport = {
  shouldRunSecondPass: boolean;
  reason: string;
  evidenceStatus: EvidenceStatus;
  missingEvidence: string[];
  underCoveredQuestions: string[];
  weakClaims: string[];
  failedExtractions: Array<{
    url?: string;
    domain?: string;
    stage?: string;
    reason?: string;
    retryable: boolean;
  }>;
  alreadyCoveredDomains: string[];
  alreadyCoveredSourceFamilies: string[];
  attemptedUrls: string[];
  attemptedDomains: string[];
  priorSearchQueries: string[];
  suggestedNextQueries: string[];
  suggestedExtractionTargets: Array<{
    url: string;
    targetTerms: string[];
    reason: string;
  }>;
};

const MAX_MISSING_EVIDENCE = 6;
const MAX_UNDER_COVERED_QUESTIONS = 4;
const MAX_WEAK_CLAIMS = 6;
const MAX_NEXT_QUERIES = 2;
const MAX_EXTRACTION_TARGETS = 2;
const MAX_QUERY_LENGTH = 140;
const MAX_TARGET_TERMS = 8;

const stopWords = new Set([
  "about",
  "after",
  "again",
  "also",
  "and",
  "answer",
  "are",
  "because",
  "before",
  "between",
  "can",
  "could",
  "does",
  "for",
  "from",
  "has",
  "have",
  "how",
  "into",
  "its",
  "latest",
  "more",
  "most",
  "need",
  "not",
  "only",
  "should",
  "source",
  "than",
  "that",
  "the",
  "their",
  "there",
  "this",
  "through",
  "use",
  "using",
  "what",
  "when",
  "where",
  "which",
  "with",
  "without",
  "would",
  "you"
]);

export function buildEvidenceGapReport(evidence: BrowserToolEvidence[], userPrompt: string): EvidenceGapReport {
  const packet = buildSynthesisEvidencePacket(evidence, userPrompt);
  const context = buildCompactResearchContext(userPrompt);
  const isFieldIntelligence = context.matchedProcesses.some((process) => process.id === "field_intelligence");
  const corpus = buildExtractedCorpus(packet);
  const requiredEvidence = unique(context.matchedProcesses.flatMap((process) => process.requiredEvidence));
  const avoidClaims = unique(context.matchedProcesses.flatMap((process) => process.avoidClaimingWithoutEvidence));
  const missingEvidence = requiredEvidence
    .filter((item) => !isCoveredByCorpus(item, corpus))
    .slice(0, MAX_MISSING_EVIDENCE);
  const underCoveredQuestions = buildUnderCoveredQuestions(userPrompt, corpus, packet.summary.extractedSourceCount, missingEvidence);
  const weakClaims = avoidClaims
    .filter((claim) => !isCoveredByCorpus(claim, corpus))
    .slice(0, MAX_WEAK_CLAIMS);
  const successfulUrls = collectSuccessfulExtractionUrls(evidence);
  const failedExtractions = collectFailedExtractions(evidence, successfulUrls);
  const alreadyCoveredDomains = unique(packet.extractedSources.map((source) => source.domain).filter(isNonEmptyString));
  const alreadyCoveredSourceFamilies = unique(packet.extractedSources.map((source) => source.sourceFamily).filter(isNonEmptyString));
  const attemptedUrls = collectAttemptedUrls(evidence);
  const attemptedDomains = unique(attemptedUrls.map((url) => inferDomain(url)).filter(isNonEmptyString));
  const priorSearchQueries = unique(
    evidence
      .filter((entry) => entry.toolName === "browser_search")
      .map((entry) => entry.searchQuery ?? entry.originSearchQuery)
      .filter(isNonEmptyString)
  );
  const suggestedExtractionTargets = failedExtractions
    .filter((failure) => failure.retryable && failure.url)
    .slice(0, MAX_EXTRACTION_TARGETS)
    .map((failure) => ({
      url: failure.url as string,
      targetTerms: buildTargetTerms(userPrompt, missingEvidence, underCoveredQuestions),
      reason: failure.reason ?? `Retry ${failure.stage ?? "extraction"} because first-pass evidence was incomplete.`
    }));
  const evidenceStatus = refineEvidenceStatus(packet.summary.evidenceStatus, packet.summary.extractedSourceCount, missingEvidence);
  const suggestedNextQueries = buildSuggestedNextQueries({
    userPrompt,
    missingEvidence,
    underCoveredQuestions,
    weakClaims,
    evidenceStatus,
    priorSearchQueries,
    hasExtractionTargets: suggestedExtractionTargets.length > 0,
    isFieldIntelligence,
    packet
  });
  const hasConcreteGap =
    missingEvidence.length > 0 ||
    underCoveredQuestions.length > 0 ||
    weakClaims.length > 0 ||
    failedExtractions.some((failure) => failure.retryable) ||
    evidenceStatus === "none" ||
    evidenceStatus === "candidates_only" ||
    evidenceStatus === "thin" ||
    evidenceStatus === "failed";
  const shouldRunSecondPass =
    evidenceStatus !== "sufficient" &&
    hasConcreteGap &&
    (suggestedNextQueries.length > 0 || suggestedExtractionTargets.length > 0);

  return {
    shouldRunSecondPass,
    reason: buildGapReason(evidenceStatus, shouldRunSecondPass, missingEvidence, underCoveredQuestions, failedExtractions),
    evidenceStatus,
    missingEvidence,
    underCoveredQuestions,
    weakClaims,
    failedExtractions,
    alreadyCoveredDomains,
    alreadyCoveredSourceFamilies,
    attemptedUrls,
    attemptedDomains,
    priorSearchQueries,
    suggestedNextQueries,
    suggestedExtractionTargets
  };
}

export function buildSecondPassBrowserToolPlan(report: EvidenceGapReport): BrowserToolPlan {
  const calls: BrowserToolPlan["calls"] = [];

  for (const target of report.suggestedExtractionTargets.slice(0, MAX_EXTRACTION_TARGETS)) {
    calls.push({
      id: `second_retry_open_${calls.length + 1}`,
      name: "browser_open_tab",
      input: { url: target.url, active: true }
    });
    calls.push({
      id: `second_retry_extract_${calls.length + 1}`,
      name: "browser_extract_page",
      input: {
        tabId: 0,
        maxChars: 9000,
        targetTerms: target.targetTerms,
        readiness: {
          timeoutMs: 15000,
          minTextChars: 120,
          stableMs: 500
        }
      }
    });
  }

  for (const query of report.suggestedNextQueries.slice(0, MAX_NEXT_QUERIES)) {
    calls.push({
      id: `second_search_${calls.length + 1}`,
      name: "browser_search",
      input: { query }
    });
  }

  return {
    version: BROWSER_TOOL_PLAN_VERSION,
    reason: report.reason,
    calls
  };
}

export function calibrateVisibleBrowserResearchGapReport(
  report: EvidenceGapReport,
  evidence: BrowserToolEvidence[],
  userPrompt: string
): EvidenceGapReport {
  const successfulExtractionCount = collectSuccessfulExtractionUrls(evidence).size;
  const hasRetryTargets = report.suggestedExtractionTargets.length > 0;
  const isFieldIntelligence = buildCompactResearchContext(userPrompt).matchedProcesses.some(
    (process) => process.id === "field_intelligence"
  );
  const allowFollowUpSearches =
    successfulExtractionCount === 0 &&
    (report.evidenceStatus === "none" || report.evidenceStatus === "candidates_only" || report.evidenceStatus === "failed");
  const allowStructuredFieldIntelligenceFollowUp =
    !allowFollowUpSearches &&
    isFieldIntelligence &&
    successfulExtractionCount > 0 &&
    report.suggestedNextQueries.some((query) => isStructuredFieldIntelligenceQuery(query, userPrompt));

  const suggestedNextQueries =
    allowFollowUpSearches || allowStructuredFieldIntelligenceFollowUp ? report.suggestedNextQueries.slice(0, 1) : [];
  const shouldRunSecondPass = hasRetryTargets || suggestedNextQueries.length > 0;
  const reason =
    shouldRunSecondPass || allowFollowUpSearches || allowStructuredFieldIntelligenceFollowUp
      ? report.reason
      : `${report.reason} Suppressed exploratory follow-up searches because first-pass extracted evidence already exists.`;

  return {
    ...report,
    shouldRunSecondPass,
    suggestedNextQueries,
    reason
  };
}

export function mergeBrowserEvidence(firstPass: BrowserToolEvidence[], secondPass: BrowserToolEvidence[]): BrowserToolEvidence[] {
  const merged = [...firstPass];
  const successfulExtractionUrls = collectSuccessfulExtractionUrls(firstPass);
  const seenCallIds = new Set(firstPass.map((entry) => entry.callId));

  for (const entry of secondPass) {
    if (seenCallIds.has(entry.callId)) {
      continue;
    }

    const url = normalizeEvidenceUrl(entry);
    if (entry.toolName === "browser_extract_page" && entry.ok && url && successfulExtractionUrls.has(url)) {
      continue;
    }

    merged.push(entry);
    seenCallIds.add(entry.callId);
    if (entry.toolName === "browser_extract_page" && entry.ok && url) {
      successfulExtractionUrls.add(url);
    }
  }

  return merged;
}

function buildExtractedCorpus(packet: ReturnType<typeof buildSynthesisEvidencePacket>): Set<string> {
  const text = packet.extractedSources
    .flatMap((source) => [
      source.title,
      source.domain,
      source.sourceFamily,
      source.trustType,
      source.freshnessNeed,
      source.sourceType,
      source.publishedDate,
      source.modifiedDate,
      source.contentType,
      source.extractionConfidence,
      ...source.relevantExcerpts,
      ...source.keySignals
    ])
    .filter(isNonEmptyString)
    .join(" ");
  return new Set(tokenize(text));
}

function buildUnderCoveredQuestions(
  userPrompt: string,
  corpus: Set<string>,
  extractedSourceCount: number,
  missingEvidence: string[]
): string[] {
  const fragments = splitPromptIntoQuestionFragments(userPrompt);
  if (extractedSourceCount === 0) {
    return fragments.slice(0, MAX_UNDER_COVERED_QUESTIONS);
  }

  const underCovered = fragments
    .filter((fragment) => !isCoveredByCorpus(fragment, corpus))
    .slice(0, MAX_UNDER_COVERED_QUESTIONS);

  if (underCovered.length > 0) {
    return underCovered;
  }

  return missingEvidence.slice(0, Math.min(2, MAX_UNDER_COVERED_QUESTIONS)).map((item) => `Evidence for ${item}`);
}

function splitPromptIntoQuestionFragments(userPrompt: string): string[] {
  const normalized = userPrompt.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return [];
  }

  return unique(
    normalized
      .split(/[?;\n]+/)
      .flatMap((fragment) => fragment.split(/\b(?:and|also)\b/i))
      .map((fragment) => fragment.trim())
      .filter((fragment) => tokenize(fragment).length >= 2)
  );
}

function refineEvidenceStatus(
  currentStatus: EvidenceStatus,
  extractedSourceCount: number,
  missingEvidence: string[]
): EvidenceStatus {
  if (
    (currentStatus === "sufficient" || currentStatus === "thin") &&
    extractedSourceCount > 0 &&
    missingEvidence.length > 0
  ) {
    return "partial";
  }
  return currentStatus;
}

function buildSuggestedNextQueries(input: {
  userPrompt: string;
  missingEvidence: string[];
  underCoveredQuestions: string[];
  weakClaims: string[];
  evidenceStatus: EvidenceStatus;
  priorSearchQueries: string[];
  hasExtractionTargets: boolean;
  isFieldIntelligence: boolean;
  packet: ReturnType<typeof buildSynthesisEvidencePacket>;
}): string[] {
  if (input.evidenceStatus === "sufficient") {
    return [];
  }

  if (input.isFieldIntelligence) {
    const fieldIntelligenceSuggestions = buildFieldIntelligenceNextQueries(input);
    if (fieldIntelligenceSuggestions.length > 0) {
      return fieldIntelligenceSuggestions;
    }
  }

  const priorQueries = new Set(input.priorSearchQueries.map(normalizeQuery));
  const priorIntents = new Set(input.priorSearchQueries.map(buildQueryIntentSignature).filter(isNonEmptyString));
  const promptAnchor = buildPromptAnchor(input.userPrompt);
  const gaps = unique([
    ...input.missingEvidence,
    ...input.underCoveredQuestions,
    ...input.weakClaims.map((claim) => `evidence for ${claim}`)
  ]);
  const selectedGaps =
    gaps.length > 0
      ? gaps
      : input.evidenceStatus === "none" || input.evidenceStatus === "candidates_only" || input.evidenceStatus === "failed"
        ? ["extracted evidence for the user request"]
        : [];
  const suggestions: string[] = [];

  for (const gap of selectedGaps) {
    const query = compactQuery(`${promptAnchor} ${gap}`);
    const normalized = normalizeQuery(query);
    const intent = buildQueryIntentSignature(query);
    if (
      query &&
      !priorQueries.has(normalized) &&
      !priorIntents.has(intent) &&
      !suggestions.some((value) => normalizeQuery(value) === normalized || buildQueryIntentSignature(value) === intent)
    ) {
      suggestions.push(query);
    }
    if (suggestions.length >= MAX_NEXT_QUERIES) {
      break;
    }
  }

  if (suggestions.length === 0 && !input.hasExtractionTargets) {
    const fallback = compactQuery(promptAnchor);
    const fallbackIntent = buildQueryIntentSignature(fallback);
    if (fallback && !priorQueries.has(normalizeQuery(fallback)) && !priorIntents.has(fallbackIntent)) {
      suggestions.push(fallback);
    }
  }

  return suggestions;
}

function buildFieldIntelligenceNextQueries(input: {
  userPrompt: string;
  missingEvidence: string[];
  underCoveredQuestions: string[];
  weakClaims: string[];
  evidenceStatus: EvidenceStatus;
  priorSearchQueries: string[];
  hasExtractionTargets: boolean;
  packet: ReturnType<typeof buildSynthesisEvidencePacket>;
}): string[] {
  const priorQueries = new Set(input.priorSearchQueries.map(normalizeQuery));
  const priorIntents = new Set(input.priorSearchQueries.map(buildQueryIntentSignature).filter(isNonEmptyString));
  const suggestions: string[] = [];
  const promptAnchor = buildFieldIntelligencePromptAnchor(input.userPrompt);
  const targetedTerms = buildFieldIntelligenceTargetTerms(
    input.userPrompt,
    input.missingEvidence,
    input.underCoveredQuestions,
    input.weakClaims
  );
  const hasExtractedSources = input.packet.extractedSources.length > 0;

  if (hasExtractedSources) {
    const targetedQuery = compactQuery([promptAnchor, ...targetedTerms].join(" "));
    pushQuerySuggestion(suggestions, targetedQuery, priorQueries, priorIntents);
  }

  const shouldAllowOrientationFallback =
    suggestions.length === 0 &&
    (input.evidenceStatus === "none" || input.evidenceStatus === "candidates_only" || input.evidenceStatus === "failed");
  if (shouldAllowOrientationFallback) {
    const orientationQuery = compactQuery([promptAnchor, ...targetedTerms].join(" "));
    pushQuerySuggestion(suggestions, orientationQuery, priorQueries, priorIntents);
  }

  if (
    suggestions.length === 0 &&
    !input.hasExtractionTargets &&
    (input.evidenceStatus === "none" || input.evidenceStatus === "candidates_only" || input.evidenceStatus === "failed")
  ) {
    const gapAnchor = compactQuery([
      buildPromptAnchor(input.userPrompt),
      ...buildGapLensTerms(input.missingEvidence, input.underCoveredQuestions, input.weakClaims)
    ].join(" "));
    pushQuerySuggestion(suggestions, gapAnchor, priorQueries, priorIntents);
  }

  return suggestions.slice(0, MAX_NEXT_QUERIES);
}

function buildPromptAnchor(userPrompt: string): string {
  const tokens = tokenize(userPrompt).slice(0, 8);
  if (tokens.length > 0) {
    return tokens.join(" ");
  }

  return userPrompt.replace(/\s+/g, " ").trim().slice(0, MAX_QUERY_LENGTH);
}

function buildFieldIntelligencePromptAnchor(userPrompt: string): string {
  const refinedTokens = tokenize(userPrompt).filter((token) => !fieldIntelligencePromptStopWords.has(token)).slice(0, 8);
  if (refinedTokens.length > 0) {
    return refinedTokens.join(" ");
  }

  return buildPromptAnchor(userPrompt);
}

function buildTargetTerms(userPrompt: string, missingEvidence: string[], underCoveredQuestions: string[]): string[] {
  return unique([
    ...tokenize(userPrompt),
    ...missingEvidence.flatMap(tokenize),
    ...underCoveredQuestions.flatMap(tokenize)
  ]).slice(0, MAX_TARGET_TERMS);
}

function compactQuery(value: string): string {
  const normalized = value
    .replace(/[^\p{L}\p{N}+#./ -]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return normalized.length <= MAX_QUERY_LENGTH ? normalized : normalized.slice(0, MAX_QUERY_LENGTH).trim();
}

function pushQuerySuggestion(
  suggestions: string[],
  query: string,
  priorQueries: Set<string>,
  priorIntents: Set<string>
): void {
  const normalized = normalizeQuery(query);
  const intent = buildQueryIntentSignature(query);
  if (
    query &&
    !priorQueries.has(normalized) &&
    !priorIntents.has(intent) &&
    !suggestions.some((value) => normalizeQuery(value) === normalized || buildQueryIntentSignature(value) === intent)
  ) {
    suggestions.push(query);
  }
}

function normalizeQuery(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function buildQueryIntentSignature(value: string): string {
  const tokens = unique(
    tokenize(value).filter(
      (token) =>
        token !== "evidence" &&
        token !== "extracted" &&
        token !== "request" &&
        token !== "requested" &&
        token !== "user"
    )
  ).slice(0, 10);

  return tokens.sort().join(" ");
}

function buildFieldIntelligenceLensTerms(userPrompt: string): string[] {
  const prompt = userPrompt.toLowerCase();
  const terms = ["discussion", "reviews"];

  if (/\b(work|working|worth|effective|actually|results|success|successful)\b/.test(prompt)) {
    terms.push("case study");
  }

  if (/\b(complaint|complaints|spam|spammy|problem|problems|fail|fails|failure|failures|overhyped|hype|moving away|move away|replaced|replace)\b/.test(prompt)) {
    terms.push("complaints");
  }

  return unique(terms).slice(0, 3);
}

function buildFieldIntelligenceTargetTerms(
  userPrompt: string,
  missingEvidence: string[],
  underCoveredQuestions: string[],
  weakClaims: string[]
): string[] {
  const prompt = userPrompt.toLowerCase();
  const gapText = [...missingEvidence, ...underCoveredQuestions, ...weakClaims].join(" ").toLowerCase();
  const terms = [...buildFieldIntelligenceLensTerms(userPrompt)];

  if (/\b(current|right now|latest|recent|today|date|context)\b/.test(prompt) || /\bdate and context\b/.test(gapText)) {
    terms.push("recent");
  }

  if (/\b(tool|tools|product|products|using|use|stack|software)\b/.test(prompt) || /\brepresentative tools or products\b/.test(gapText)) {
    terms.push("tools");
  }

  if (/\b(automate|automation|workflow|workflows|stage|stages|process)\b/.test(prompt) || /\bworkflow stages\b/.test(gapText)) {
    terms.push("workflow");
  }

  if (
    /\b(work|working|worth|effective|actually|results|success|successful|judge)\b/.test(prompt) ||
    /\bfeedback loop|feedback loops|signals\b/.test(gapText)
  ) {
    terms.push("metrics");
    terms.push("examples");
  }

  if (
    /\b(contradicted|primary|official|limitation|reliability|consensus)\b/.test(gapText) ||
    /\b(still worth|moving to|moving away|replaced|replace)\b/.test(prompt)
  ) {
    terms.push("official");
  }

  return unique(terms).slice(0, 5);
}

function buildGapLensTerms(
  missingEvidence: string[],
  underCoveredQuestions: string[],
  weakClaims: string[]
): string[] {
  const combined = [...missingEvidence, ...underCoveredQuestions, ...weakClaims]
    .flatMap(tokenize)
    .filter((token) => !gapLensStopWords.has(token));
  return unique(combined).slice(0, 4);
}

function isStructuredFieldIntelligenceQuery(query: string, userPrompt: string): boolean {
  if (!/\b(discussion|reviews|case study|complaints|recent|tools|workflow|metrics|examples|official)\b/i.test(query)) {
    return false;
  }

  const anchorTokens = new Set(tokenize(buildFieldIntelligencePromptAnchor(userPrompt)));
  const overlap = tokenize(query).filter((token) => anchorTokens.has(token)).length;
  return overlap >= Math.min(3, anchorTokens.size);
}

function isCoveredByCorpus(value: string, corpus: Set<string>): boolean {
  const tokens = tokenize(value);
  if (tokens.length === 0 || corpus.size === 0) {
    return false;
  }

  const hitCount = tokens.filter((token) => corpus.has(token)).length;
  return hitCount >= Math.min(2, tokens.length);
}

function collectSuccessfulExtractionUrls(evidence: BrowserToolEvidence[]): Set<string> {
  return new Set(
    evidence
      .filter((entry) => entry.toolName === "browser_extract_page" && entry.ok && typeof entry.text === "string" && entry.text.trim())
      .map(normalizeEvidenceUrl)
      .filter(isNonEmptyString)
  );
}

function collectFailedExtractions(
  evidence: BrowserToolEvidence[],
  successfulUrls: Set<string>
): EvidenceGapReport["failedExtractions"] {
  return evidence
    .filter(
      (entry) =>
        !entry.ok &&
        (entry.toolName === "browser_extract_page" ||
          entry.toolName === "browser_wait_for_page_ready" ||
          entry.stage === "extract" ||
          entry.stage === "ready")
    )
    .map((entry) => {
      const url = normalizeEvidenceUrl(entry);
      const reason = entry.reason ?? entry.error ?? entry.summary;
      return {
        url: url ?? entry.url ?? entry.finalUrl ?? entry.selectedUrl,
        domain: inferDomain(url ?? entry.url ?? entry.finalUrl ?? entry.selectedUrl),
        stage: entry.stage,
        reason,
        retryable: isRetryableFailure(entry, url, successfulUrls)
      };
    });
}

function isRetryableFailure(entry: BrowserToolEvidence, normalizedUrl: string | undefined, successfulUrls: Set<string>): boolean {
  if (!normalizedUrl || successfulUrls.has(normalizedUrl)) {
    return false;
  }

  if (entry.stage !== "ready" && entry.stage !== "extract" && entry.toolName !== "browser_extract_page") {
    return false;
  }

  const text = `${entry.reason ?? ""} ${entry.error ?? ""} ${entry.summary ?? ""}`.toLowerCase();
  if (/\b(login|sign in|forbidden|access denied|permission|policy)\b/.test(text)) {
    return false;
  }

  return /\b(timeout|timed out|ready|readiness|visible text|no page text|returned no|below|stability|script|injection)\b/.test(text);
}

function collectAttemptedUrls(evidence: BrowserToolEvidence[]): string[] {
  return unique(
    evidence
      .filter((entry) => entry.stage === "open" || entry.stage === "navigate" || entry.stage === "ready" || entry.stage === "extract")
      .flatMap((entry) => [entry.selectedUrl, entry.finalUrl, entry.url])
      .filter(isNonEmptyString)
      .map((url) => normalizeSearchUrl(url) ?? url)
  );
}

function normalizeEvidenceUrl(entry: BrowserToolEvidence): string | undefined {
  return normalizeSearchUrl(entry.url ?? entry.finalUrl ?? entry.selectedUrl ?? "") ?? undefined;
}

function inferDomain(rawUrl?: string): string | undefined {
  if (!rawUrl) {
    return undefined;
  }

  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return undefined;
  }
}

function buildGapReason(
  status: EvidenceStatus,
  shouldRun: boolean,
  missingEvidence: string[],
  underCoveredQuestions: string[],
  failedExtractions: EvidenceGapReport["failedExtractions"]
): string {
  if (!shouldRun) {
    return status === "sufficient"
      ? "First-pass extracted evidence is sufficient for synthesis."
      : "No concrete second-pass query or retry target was derived from first-pass gaps.";
  }

  if (failedExtractions.some((failure) => failure.retryable)) {
    return "First pass left retryable extraction failures and unresolved evidence gaps.";
  }

  if (missingEvidence.length > 0) {
    return `First pass is ${status}; missing evidence includes ${missingEvidence.slice(0, 2).join(", ")}.`;
  }

  if (underCoveredQuestions.length > 0) {
    return `First pass is ${status}; under-covered question: ${underCoveredQuestions[0]}.`;
  }

  return `First pass is ${status}; a bounded follow-up search may improve extracted evidence.`;
}

function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9+#.-]+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 3 && !stopWords.has(token));
}

function unique<T>(values: T[]): T[] {
  return Array.from(new Set(values));
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

const fieldIntelligencePromptStopWords = new Set([
  "people",
  "right",
  "now",
  "using",
  "saying",
  "still",
  "worth",
  "actually",
  "seems",
  "seem",
  "working",
  "current",
  "latest"
]);

const gapLensStopWords = new Set([
  "multiple",
  "representative",
  "workflow",
  "stages",
  "signals",
  "feedback",
  "loops",
  "whether",
  "claims",
  "claim",
  "evidence",
  "anecdotal",
  "contradicted",
  "primary",
  "sources",
  "source"
]);
