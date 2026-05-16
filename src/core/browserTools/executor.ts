import {
  BROWSER_TOOL_MESSAGE_TYPE,
  type BrowserToolCall,
  type BrowserSearchResultCandidate,
  type BrowserToolEvidence,
  type BrowserToolEvidenceStage,
  type BrowserToolName,
  type BrowserToolPlan,
  type BrowserToolRuntimeRequest,
  type BrowserToolRuntimeResponse,
  type BrowserToolTransport,
  type PageContentType,
  type ResearchPass,
  type SourceCandidateType
} from "./types";
import { buildCompactResearchContext, type CompactResearchContext } from "../aiResearchMap";
import {
  normalizeSearchUrl,
  rankSearchResultCandidates,
  selectSearchResultCandidatesFromRanked,
  type ScoredSearchResult
} from "./searchSelection";
import { classifySourceCandidate } from "./sourceClassification";
import { isAllowedHttpUrl, isBrowserToolName, validateBrowserToolPlan } from "./validation";

export type BrowserToolExecutionResult = {
  plan: BrowserToolPlan;
  evidence: BrowserToolEvidence[];
  controlledTabId?: number;
};

export type ExecuteBrowserToolPlanOptions = {
  researchContext?: CompactResearchContext;
  researchPass?: ResearchPass;
  excludedUrls?: Iterable<string>;
  excludedDomains?: Iterable<string>;
  controlledTabId?: number;
  userPrompt?: string;
};

const MAX_SEARCH_CANDIDATES_FOR_RUNTIME = 4;
const FIELD_INTELLIGENCE_MAX_SEARCH_CANDIDATES_FOR_RUNTIME = 6;

type BrowserToolEvidenceContext = {
  researchPass?: ResearchPass;
  originSearchQuery?: string;
  selectedUrl?: string;
  finalUrl?: string;
  sourceFamily?: string;
  trustType?: string;
  freshnessNeed?: string;
  candidateIndex?: number;
  sourceTitle?: string;
  sourceSnippet?: string;
  stage?: BrowserToolEvidenceStage;
};

type ControlledTabState = {
  tabId?: number;
};

export async function executeBrowserToolPlan(
  planInput: unknown,
  transport: BrowserToolTransport = createChromeBrowserToolTransport(),
  options: ExecuteBrowserToolPlanOptions = {}
): Promise<BrowserToolExecutionResult> {
  const validation = validateBrowserToolPlan(planInput);
  if (!validation.valid) {
    throw new Error(
      `Invalid browser tool plan: ${validation.errors.map((error) => `${error.path} ${error.message}`).join("; ")}`
    );
  }

  const researchContext = options.researchContext ?? buildCompactResearchContext("");
  const researchPass = options.researchPass ?? "first";
  const calls = validation.plan.calls;
  const evidence: BrowserToolEvidence[] = [];
  const controlledTab: ControlledTabState = {
    tabId: isPositiveInteger(options.controlledTabId) ? options.controlledTabId : undefined
  };

  console.debug("[browserTools] executing plan", {
    callCount: calls.length,
    toolNames: calls.map((call) => call.name)
  });

  for (let index = 0; index < calls.length; index += 1) {
    const call = calls[index];

    if (call.name === "browser_search") {
      const skipUntil = skipModelExtractionCalls(calls, index + 1);
      const skipReason = buildDuplicateSearchSkipReason(call.input.query, evidence);
      if (skipReason) {
        evidence.push(
          attachContextToEvidence(
            {
              callId: call.id,
              toolName: call.name,
              ok: true,
              summary: "Skipped redundant browser search.",
              searchQuery: call.input.query.trim(),
              searchResults: [],
              reason: skipReason
            },
            {
              researchPass,
              originSearchQuery: call.input.query,
              stage: "search"
            }
          )
        );
        index = skipUntil - 1;
        continue;
      }

      const searchEvidence = await executeToolWithFailureCapture(transport, call, evidence, {
        researchPass,
        originSearchQuery: call.input.query,
        stage: "search"
      });

      const preparation = prepareSearchCandidatesForExecution(searchEvidence, researchContext, {
        excludedUrls: combineUniqueStrings(options.excludedUrls, collectAttemptedUrls(evidence.slice(0, -1))),
        excludedDomains: combineUniqueStrings(options.excludedDomains, collectAttemptedDomains(evidence.slice(0, -1)))
      });
      searchEvidence.searchResults = annotateRankedSearchCandidates(preparation.ranked, preparation.selected);

      if (!searchAddsCoverage(preparation.ranked, evidence.slice(0, -1), researchContext)) {
        searchEvidence.reason = appendReason(
          searchEvidence.reason,
          "Skipped extraction because this search did not add new source coverage beyond earlier searches."
        );
        index = skipUntil - 1;
        continue;
      }

      if (preparation.selected.length === 0) {
        searchEvidence.reason = appendReason(
          searchEvidence.reason,
          "Skipped extraction because no new candidates remained after prior URL/domain exclusions."
        );
        index = skipUntil - 1;
        continue;
      }

      await runSingleTabExtractionSequence(
        transport,
        preparation.selected,
        call.id,
        evidence,
        controlledTab,
        researchContext,
        options.userPrompt,
        {
          researchPass,
          originSearchQuery: call.input.query
        }
      );
      index = skipUntil - 1;
      continue;
    }

    if (call.name === "browser_open_tab") {
      await executeControlledOpenTab(transport, call, evidence, controlledTab, { researchPass });
      continue;
    }

    const controlledCall = applyDeterministicExtractionTargets(
      applyControlledTabToCall(call, controlledTab),
      researchContext,
      options.userPrompt
    );
    const callEvidence = await executeToolWithFailureCapture(
      transport,
      controlledCall,
      evidence,
      buildPlanCallEvidenceContext(call, controlledCall, { researchPass })
    );
    updateControlledTabFromEvidence(controlledTab, controlledCall, callEvidence);
  }

  console.debug("[browserTools] execution complete", {
    callCount: calls.length,
    successCount: evidence.filter((item) => item.ok).length,
    failureCount: evidence.filter((item) => !item.ok).length,
    toolNames: calls.map((call) => call.name)
  });

  return {
    plan: validation.plan,
    evidence,
    controlledTabId: controlledTab.tabId
  };
}

export function createChromeBrowserToolTransport(): BrowserToolTransport {
  return (call: BrowserToolCall) =>
    new Promise<BrowserToolEvidence>((resolve, reject) => {
      if (!globalThis.chrome?.runtime?.sendMessage) {
        reject(new Error("Chrome extension messaging is not available."));
        return;
      }

      const request: BrowserToolRuntimeRequest = {
        type: BROWSER_TOOL_MESSAGE_TYPE,
        call
      };

      chrome.runtime.sendMessage(request, (response: BrowserToolRuntimeResponse | undefined) => {
        const runtimeError = chrome.runtime.lastError;
        if (runtimeError) {
          reject(new Error(runtimeError.message));
          return;
        }

        if (!response) {
          reject(new Error("Browser tool runtime did not return a response."));
          return;
        }

        if (!response.ok) {
          reject(new Error(response.error));
          return;
        }

        resolve(response.evidence);
      });
    });
}

async function runSingleTabExtractionSequence(
  transport: BrowserToolTransport,
  selectedCandidates: BrowserSearchResultCandidate[],
  searchCallId: string,
  evidence: BrowserToolEvidence[],
  controlledTab: ControlledTabState,
  researchContext: CompactResearchContext,
  userPrompt: string | undefined,
  passContext: Pick<BrowserToolEvidenceContext, "researchPass" | "originSearchQuery"> = {}
): Promise<void> {
  console.debug("[browserTools] selected candidates for extraction", {
    searchCallId,
    selectedCount: selectedCandidates.length,
    candidates: selectedCandidates.map((candidate, index) => ({
      candidateIndex: index + 1,
      url: candidate.url,
      sourceFamily: candidate.sourceFamily,
      rank: candidate.rank
    }))
  });

  const cap = Math.min(selectedCandidates.length, getRuntimeSearchCandidateCap(researchContext));
  for (let index = 0; index < cap; index += 1) {
    const candidate = selectedCandidates[index];
    const context = buildCandidateEvidenceContext(candidate, index + 1, passContext);

    console.debug("[browserTools] extraction candidate", {
      searchCallId,
      candidateIndex: context.candidateIndex,
      stage: "selection",
      selectedUrl: context.selectedUrl,
      sourceFamily: context.sourceFamily
    });

    const existingTabId = controlledTab.tabId;
    let tabReadyForCandidate = false;

    if (!existingTabId) {
      console.debug("[browserTools] extraction stage", {
        searchCallId,
        candidateIndex: context.candidateIndex,
        stage: "open",
        selectedUrl: context.selectedUrl,
        sourceFamily: context.sourceFamily
      });
      const openEvidence = await executeToolWithFailureCapture(
        transport,
        {
          id: `${searchCallId}-open-${index + 1}`,
          name: "browser_open_tab",
          input: { url: candidate.url, active: true }
        },
        evidence,
        {
          ...context,
          stage: "open"
        }
      );
      context.finalUrl = openEvidence.finalUrl ?? openEvidence.url ?? context.finalUrl;
      updateControlledTabFromEvidence(
        controlledTab,
        {
          id: `${searchCallId}-open-${index + 1}`,
          name: "browser_open_tab",
          input: { url: candidate.url, active: true }
        },
        openEvidence
      );
      tabReadyForCandidate = openEvidence.ok;
      console.debug("[browserTools] extraction stage complete", {
        searchCallId,
        candidateIndex: context.candidateIndex,
        stage: "open",
        selectedUrl: context.selectedUrl,
        finalUrl: context.finalUrl,
        evidenceOk: openEvidence.ok
      });
    } else {
      console.debug("[browserTools] extraction stage", {
        searchCallId,
        candidateIndex: context.candidateIndex,
        stage: "navigate",
        selectedUrl: context.selectedUrl,
        sourceFamily: context.sourceFamily
      });
      const navigateEvidence = await executeToolWithFailureCapture(
        transport,
        {
          id: `${searchCallId}-nav-${index + 1}`,
          name: "browser_navigate_tab",
          input: { tabId: existingTabId, url: candidate.url }
        },
        evidence,
        {
          ...context,
          stage: "navigate"
        }
      );
      context.finalUrl = navigateEvidence.finalUrl ?? navigateEvidence.url ?? candidate.url;
      updateControlledTabFromEvidence(
        controlledTab,
        {
          id: `${searchCallId}-nav-${index + 1}`,
          name: "browser_navigate_tab",
          input: { tabId: existingTabId, url: candidate.url }
        },
        navigateEvidence
      );
      tabReadyForCandidate = navigateEvidence.ok;
      console.debug("[browserTools] extraction stage complete", {
        searchCallId,
        candidateIndex: context.candidateIndex,
        stage: "navigate",
        selectedUrl: context.selectedUrl,
        finalUrl: context.finalUrl
      });
    }

    const activeTabId = controlledTab.tabId;
    if (!tabReadyForCandidate || !activeTabId) {
      continue;
    }

    console.debug("[browserTools] extraction stage", {
      searchCallId,
      candidateIndex: context.candidateIndex,
      stage: "extract",
      selectedUrl: context.selectedUrl,
      finalUrl: context.finalUrl
    });
    const extracted = await executeToolWithFailureCapture(
      transport,
      {
        id: `${searchCallId}-extract-${index + 1}`,
        name: "browser_extract_page",
        input: {
          tabId: activeTabId,
          maxChars: 6000,
          targetTerms: buildDeterministicTargetTerms({
            userPrompt,
            originSearchQuery: passContext.originSearchQuery,
            researchContext,
            candidate
          })
        }
      },
      evidence,
      {
        ...context,
        stage: "extract"
      }
    );
    context.finalUrl = extracted.finalUrl ?? extracted.url ?? context.finalUrl;
    console.debug("[browserTools] extraction stage complete", {
      searchCallId,
      candidateIndex: context.candidateIndex,
      stage: "extract",
      selectedUrl: context.selectedUrl,
      finalUrl: context.finalUrl,
      evidenceOk: extracted.ok
    });
  }
}

function buildCandidateEvidenceContext(
  candidate: BrowserSearchResultCandidate,
  candidateIndex: number,
  passContext: Pick<BrowserToolEvidenceContext, "researchPass" | "originSearchQuery">
): BrowserToolEvidenceContext {
  return {
    ...passContext,
    selectedUrl: candidate.url,
    finalUrl: candidate.url,
    sourceFamily: candidate.sourceFamily,
    trustType: candidate.trustType,
    freshnessNeed: candidate.freshnessNeed,
    candidateIndex,
    sourceTitle: candidate.title,
    sourceSnippet: candidate.snippet
  };
}

async function executeControlledOpenTab(
  transport: BrowserToolTransport,
  call: Extract<BrowserToolCall, { name: "browser_open_tab" }>,
  evidence: BrowserToolEvidence[],
  controlledTab: ControlledTabState,
  passContext: Pick<BrowserToolEvidenceContext, "researchPass"> = {}
): Promise<BrowserToolEvidence> {
  const existingTabId = controlledTab.tabId;
  const controlledCall: BrowserToolCall = existingTabId
    ? {
        id: call.id,
        name: "browser_navigate_tab",
        input: { tabId: existingTabId, url: call.input.url }
      }
    : call;

  const result = await executeToolWithFailureCapture(
    transport,
    controlledCall,
    evidence,
    {
      ...passContext,
      selectedUrl: call.input.url,
      finalUrl: call.input.url,
      stage: existingTabId ? "navigate" : "open"
    }
  );
  updateControlledTabFromEvidence(controlledTab, controlledCall, result);
  return result;
}

function applyControlledTabToCall(call: BrowserToolCall, controlledTab: ControlledTabState): BrowserToolCall {
  if (!controlledTab.tabId) {
    return call;
  }

  switch (call.name) {
    case "browser_navigate_tab":
      return {
        ...call,
        input: {
          ...call.input,
          tabId: controlledTab.tabId
        }
      };
    case "browser_wait_for_page_ready":
      return {
        ...call,
        input: {
          ...call.input,
          tabId: controlledTab.tabId
        }
      };
    case "browser_extract_page":
      return {
        ...call,
        input: {
          ...call.input,
          tabId: controlledTab.tabId
        }
      };
    case "browser_close_tab":
      return {
        ...call,
        input: {
          ...call.input,
          tabId: controlledTab.tabId
        }
      };
    default:
      return call;
  }
}

function applyDeterministicExtractionTargets(
  call: BrowserToolCall,
  researchContext: CompactResearchContext,
  userPrompt: string | undefined
): BrowserToolCall {
  if (call.name !== "browser_extract_page") {
    return call;
  }

  if (call.input.targetTerms && call.input.targetTerms.length > 0) {
    return call;
  }

  return {
    ...call,
    input: {
      ...call.input,
      targetTerms: buildDeterministicTargetTerms({
        userPrompt,
        researchContext
      })
    }
  };
}

function buildPlanCallEvidenceContext(
  originalCall: BrowserToolCall,
  controlledCall: BrowserToolCall,
  passContext: Pick<BrowserToolEvidenceContext, "researchPass">
): BrowserToolEvidenceContext {
  const stage = inferEvidenceStage(controlledCall).stage;
  const url =
    originalCall.name === "browser_open_tab" || originalCall.name === "browser_navigate_tab"
      ? originalCall.input.url
      : controlledCall.name === "browser_navigate_tab"
        ? controlledCall.input.url
        : undefined;

  return {
    ...passContext,
    stage,
    selectedUrl: url,
    finalUrl: url
  };
}

function updateControlledTabFromEvidence(
  controlledTab: ControlledTabState,
  call: BrowserToolCall,
  evidence: BrowserToolEvidence
): void {
  if (!evidence.ok) {
    return;
  }

  if ((call.name === "browser_open_tab" || call.name === "browser_navigate_tab") && isPositiveInteger(evidence.tabId)) {
    controlledTab.tabId = evidence.tabId;
    return;
  }

  if (call.name === "browser_close_tab" && controlledTab.tabId === call.input.tabId) {
    controlledTab.tabId = undefined;
  }
}

function skipModelExtractionCalls(calls: BrowserToolPlan["calls"], startIndex: number): number {
  let index = startIndex;
  while (index < calls.length) {
    const current = calls[index];
    if (
      current.name === "browser_open_tab" ||
      current.name === "browser_navigate_tab" ||
      current.name === "browser_wait_for_page_ready" ||
      current.name === "browser_extract_page" ||
      current.name === "browser_close_tab"
    ) {
      index += 1;
      continue;
    }

    break;
  }
  return index;
}

function prepareSearchCandidatesForExecution(
  searchEvidence: BrowserToolEvidence,
  context: CompactResearchContext,
  options: Pick<ExecuteBrowserToolPlanOptions, "excludedUrls" | "excludedDomains"> = {}
): { ranked: ScoredSearchResult[]; selected: BrowserSearchResultCandidate[] } {
  const rawCandidates = normalizeSearchCandidatePayload(searchEvidence.searchResults);
  if (rawCandidates.length === 0) {
    return { ranked: [], selected: [] };
  }

  const ranked = rankSearchResultCandidates(rawCandidates, context);
  const filteredRanked = filterExcludedRankedCandidates(ranked, options);
  const candidateCap = getRuntimeSearchCandidateCap(context);
  const selected = selectSearchResultCandidatesFromRanked(filteredRanked, context, {
    maxCandidatesPerSourceFamily: 2,
    maxCandidatesTotal: candidateCap
  });

  return {
    ranked,
    selected: selected.slice(0, candidateCap)
  };
}

function buildDeterministicTargetTerms(input: {
  userPrompt?: string;
  originSearchQuery?: string;
  researchContext: CompactResearchContext;
  candidate?: BrowserSearchResultCandidate;
}): string[] {
  const phraseTerms = [
    input.userPrompt,
    input.originSearchQuery,
    input.candidate?.title,
    input.candidate?.snippet,
    ...input.researchContext.matchedProcesses.flatMap((process) => [
      ...process.requiredEvidence,
      ...process.completionSignals,
      ...process.avoidClaimingWithoutEvidence
    ]),
    ...input.researchContext.sourceFamilies.flatMap((family) => family.queryHints)
  ].filter((value): value is string => typeof value === "string" && value.trim().length > 0);
  const promptText = [input.userPrompt, input.originSearchQuery, input.candidate?.title, input.candidate?.snippet]
    .filter(Boolean)
    .join(" ");
  const tokens = phraseTerms.flatMap(tokenizeTargetTerms);
  const normalizedPhrases = phraseTerms
    .map((term) => term.toLowerCase().replace(/\s+/g, " ").trim())
    .filter((term) => term.length >= 3 && term.length <= 80);
  const counterEvidenceTerms = /\b(vs\.?|versus|compare|comparison|alternative|complaint|issue|problem|limit|limitation|caveat|drawback|tradeoff)\b/i.test(
    promptText
  )
    ? ["limitations", "caveats", "drawbacks", "complaints", "issues", "tradeoffs", "alternatives", "compared"]
    : [];

  return unique([...normalizedPhrases, ...tokens, ...counterEvidenceTerms])
    .filter((term) => term.length >= 3 && term.length <= 80)
    .slice(0, 24);
}

function tokenizeTargetTerms(value: string): string[] {
  const stopWords = new Set([
    "about",
    "after",
    "also",
    "and",
    "are",
    "can",
    "does",
    "for",
    "from",
    "how",
    "into",
    "latest",
    "more",
    "most",
    "need",
    "should",
    "that",
    "the",
    "their",
    "this",
    "what",
    "when",
    "where",
    "which",
    "with",
    "without",
    "would",
    "you"
  ]);
  return value
    .toLowerCase()
    .split(/[^a-z0-9+#.-]+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 3 && !stopWords.has(token));
}

function unique<T>(values: T[]): T[] {
  return Array.from(new Set(values));
}

function normalizeSearchCandidatePayload(
  rawCandidates: unknown
): BrowserSearchResultCandidate[] {
  if (!Array.isArray(rawCandidates)) {
    return [];
  }

  return rawCandidates
    .flatMap((value) => normalizeCandidate(value))
    .filter((candidate): candidate is BrowserSearchResultCandidate => candidate !== null);
}

function normalizeCandidate(candidate: unknown): BrowserSearchResultCandidate[] {
  if (!isRecord(candidate)) {
    return [];
  }

  const title = typeof candidate.title === "string" ? candidate.title.trim() : "";
  const url = typeof candidate.url === "string" ? candidate.url.trim() : "";
  const rank = Number.isInteger(candidate.rank as number) && typeof candidate.rank === "number" ? candidate.rank : 0;
  const snippet = typeof candidate.snippet === "string" ? candidate.snippet.trim() : undefined;

  if (!title || !url) {
    return [];
  }

  if (!isAllowedHttpUrl(url) || isSearchEngineShellUrl(url)) {
    return [];
  }

  return [
    {
      title,
      url,
      snippet,
      rank,
      domain: typeof candidate.domain === "string" && candidate.domain.trim().length > 0 ? candidate.domain.trim() : undefined,
      sourceFamily: typeof candidate.sourceFamily === "string" ? candidate.sourceFamily.trim() : undefined,
      trustType: typeof candidate.trustType === "string" ? candidate.trustType.trim() : undefined,
      freshnessNeed: typeof candidate.freshnessNeed === "string" ? candidate.freshnessNeed.trim() : undefined,
      sourceClassification: normalizeSourceClassification(candidate.sourceClassification),
      selectionScore:
        typeof candidate.selectionScore === "number" && Number.isFinite(candidate.selectionScore)
          ? candidate.selectionScore
          : undefined,
      selectionRank:
        typeof candidate.selectionRank === "number" && Number.isInteger(candidate.selectionRank) && candidate.selectionRank > 0
          ? candidate.selectionRank
          : undefined,
      matchingSourceFamilies: normalizeStringArray(candidate.matchingSourceFamilies, 8, 80),
      selectedForExtraction: typeof candidate.selectedForExtraction === "boolean" ? candidate.selectedForExtraction : undefined
    }
  ];
}

function inferCandidateDomain(rawUrl: string): string | undefined {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return undefined;
  }
}

function filterExcludedRankedCandidates(
  candidates: ScoredSearchResult[],
  options: Pick<ExecuteBrowserToolPlanOptions, "excludedUrls" | "excludedDomains">
): ScoredSearchResult[] {
  const excludedUrls = new Set(Array.from(options.excludedUrls ?? []).map((url) => normalizeSearchUrl(url) ?? url));
  const excludedDomains = new Set(Array.from(options.excludedDomains ?? []).map((domain) => domain.toLowerCase()));

  return candidates.filter((entry) => {
    const normalized = normalizeSearchUrl(entry.result.url) ?? entry.result.url;
    if (excludedUrls.has(normalized)) {
      return false;
    }

    const domain = entry.result.domain ?? inferCandidateDomain(entry.result.url);
    return !(domain && excludedDomains.has(domain.toLowerCase()));
  });
}

function getRuntimeSearchCandidateCap(context: CompactResearchContext): number {
  return context.matchedProcesses.some((process) => process.id === "field_intelligence")
    ? FIELD_INTELLIGENCE_MAX_SEARCH_CANDIDATES_FOR_RUNTIME
    : MAX_SEARCH_CANDIDATES_FOR_RUNTIME;
}

function annotateRankedSearchCandidates(
  ranked: ScoredSearchResult[],
  selected: BrowserSearchResultCandidate[]
): BrowserSearchResultCandidate[] {
  const selectedUrls = new Set(selected.map((candidate) => normalizeSearchUrl(candidate.url) ?? candidate.url));
  return ranked.map((entry, index) => ({
    ...entry.result,
    selectionScore: entry.score,
    selectionRank: index + 1,
    matchingSourceFamilies: entry.matchingSourceFamilies,
    selectedForExtraction: selectedUrls.has(normalizeSearchUrl(entry.result.url) ?? entry.result.url)
  }));
}

function collectAttemptedUrls(evidence: BrowserToolEvidence[]): string[] {
  return Array.from(
    new Set(
      evidence
        .filter((entry) => entry.stage === "open" || entry.stage === "navigate" || entry.stage === "extract" || entry.stage === "ready")
        .flatMap((entry) => [entry.selectedUrl, entry.finalUrl, entry.url])
        .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    )
  );
}

function collectAttemptedDomains(evidence: BrowserToolEvidence[]): string[] {
  return Array.from(
    new Set(
      collectAttemptedUrls(evidence)
        .map((url) => inferCandidateDomain(url))
        .filter((value): value is string => typeof value === "string" && value.length > 0)
    )
  );
}

function combineUniqueStrings(...values: Array<Iterable<string> | undefined>): string[] {
  const combined = new Set<string>();
  for (const iterable of values) {
    if (!iterable) {
      continue;
    }
    for (const value of iterable) {
      if (typeof value === "string" && value.trim().length > 0) {
        combined.add(value.trim());
      }
    }
  }
  return Array.from(combined);
}

function searchAddsCoverage(
  ranked: ScoredSearchResult[],
  priorEvidence: BrowserToolEvidence[],
  context: CompactResearchContext
): boolean {
  if (ranked.length === 0) {
    return false;
  }

  const priorCandidates = priorEvidence
    .filter((entry) => entry.toolName === "browser_search")
    .flatMap((entry) => entry.searchResults ?? []);
  if (priorCandidates.length === 0) {
    return true;
  }

  const seenDomains = new Set(
    priorCandidates
      .map((candidate) => candidate.domain ?? inferCandidateDomain(candidate.url))
      .filter((value): value is string => typeof value === "string" && value.length > 0)
      .map((value) => value.toLowerCase())
  );
  const seenSourceFamilies = new Set(
    priorCandidates
      .map((candidate) => candidate.sourceFamily)
      .filter((value): value is string => typeof value === "string" && value.length > 0)
  );
  const seenSourceTypes = new Set(
    priorCandidates
      .map((candidate) => candidate.sourceClassification?.sourceType)
      .filter((value): value is SourceCandidateType => typeof value === "string" && value.length > 0)
  );
  const coverageWindow = ranked.slice(0, getRuntimeSearchCandidateCap(context));

  return coverageWindow.some((entry) => {
    const domain = (entry.result.domain ?? inferCandidateDomain(entry.result.url))?.toLowerCase();
    const sourceFamily = entry.result.sourceFamily;
    const sourceType = entry.result.sourceClassification?.sourceType;

    return (
      (domain && !seenDomains.has(domain)) ||
      (sourceFamily && !seenSourceFamilies.has(sourceFamily)) ||
      (sourceType && !seenSourceTypes.has(sourceType))
    );
  });
}

function buildDuplicateSearchSkipReason(query: string, evidence: BrowserToolEvidence[]): string | undefined {
  const normalizedQuery = normalizeQuerySignature(query);
  if (!normalizedQuery) {
    return undefined;
  }

  const priorSearches = evidence.filter(
    (entry) =>
      entry.toolName === "browser_search" &&
      entry.ok &&
      typeof entry.searchQuery === "string" &&
      (entry.searchResults?.length ?? 0) > 0
  );

  if (priorSearches.some((entry) => normalizeQuerySignature(entry.searchQuery ?? "") === normalizedQuery)) {
    return "Skipped duplicate browser search because an earlier search already covered the same query intent.";
  }

  return undefined;
}

function normalizeQuerySignature(query: string): string {
  const stopWords = new Set([
    "a",
    "about",
    "again",
    "all",
    "an",
    "and",
    "are",
    "best",
    "current",
    "evidence",
    "for",
    "from",
    "how",
    "latest",
    "people",
    "right",
    "say",
    "saying",
    "search",
    "still",
    "that",
    "the",
    "their",
    "this",
    "use",
    "using",
    "what",
    "who",
    "with"
  ]);

  return Array.from(
    new Set(
      query
        .toLowerCase()
        .split(/[^a-z0-9+#.-]+/)
        .map((token) => token.trim())
        .filter((token) => token.length >= 3 && !stopWords.has(token))
    )
  )
    .sort()
    .join(" ");
}

function appendReason(existing: string | undefined, addition: string): string {
  if (!existing || existing.trim().length === 0) {
    return addition;
  }
  return `${existing} ${addition}`.trim();
}

function isSearchEngineShellUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    const path = parsed.pathname.toLowerCase();

    if (host === "google.com" || host === "search.google.com") {
      return true;
    }

    if (host === "support.google.com" && (path === "/websearch" || path.startsWith("/websearch/"))) {
      return true;
    }

    if (host === "bing.com" && (path === "/search" || path.startsWith("/ck/"))) {
      return true;
    }

    if (host === "duckduckgo.com" && (path === "/" || path === "/html/") && parsed.searchParams.has("q")) {
      return true;
    }

    if (host === "search.yahoo.com" && path.startsWith("/search")) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

async function executeToolWithFailureCapture(
  transport: BrowserToolTransport,
  call: BrowserToolCall,
  evidenceAccumulator?: BrowserToolEvidence[],
  evidenceContext?: BrowserToolEvidenceContext
): Promise<BrowserToolEvidence> {
  try {
    const normalized = attachContextToEvidence(
      normalizeEvidence(await transport(call), call),
      evidenceContext
    );
    evidenceAccumulator?.push(normalized);
    return normalized;
  } catch (error) {
    const inferred = inferEvidenceStage(call, evidenceContext);
    const fallbackEvidence: BrowserToolEvidence = {
      callId: call.id,
      toolName: call.name,
      ok: false,
      summary: `Browser tool failed during ${inferred.stage} stage.`,
      error: error instanceof Error ? error.message : "Unknown browser tool error.",
      errorCode: getErrorCode(error),
      stage: inferred.stage
    };
    const withContext = attachContextToEvidence(fallbackEvidence, evidenceContext);
    console.warn("[browserTools] extraction stage failed", {
      callId: withContext.callId,
      toolName: withContext.toolName,
      stage: withContext.stage,
      selectedUrl: withContext.selectedUrl,
      finalUrl: withContext.finalUrl,
      sourceFamily: withContext.sourceFamily,
      candidateIndex: withContext.candidateIndex,
      errorCode: withContext.errorCode,
      error: withContext.error
    });
    evidenceAccumulator?.push(withContext);
    return withContext;
  }
}

function normalizeEvidence(rawEvidence: unknown, call: BrowserToolCall): BrowserToolEvidence {
  if (!isRecord(rawEvidence)) {
    throw new Error("Browser tool returned invalid evidence object.");
  }

  if (typeof rawEvidence.ok !== "boolean" || typeof rawEvidence.summary !== "string" || rawEvidence.summary.trim().length === 0) {
    throw new Error("Browser tool returned invalid evidence object.");
  }

  const normalizedSearchResults = normalizeSearchCandidatePayload(rawEvidence.searchResults);

  const evidence: BrowserToolEvidence = {
    callId: typeof rawEvidence.callId === "string" && rawEvidence.callId.trim().length > 0 ? rawEvidence.callId : call.id,
    toolName: isBrowserToolName(rawEvidence.toolName) ? rawEvidence.toolName : call.name,
    ok: rawEvidence.ok,
    summary: rawEvidence.summary,
    researchPass: rawEvidence.researchPass === "first" || rawEvidence.researchPass === "second" ? rawEvidence.researchPass : undefined,
    originSearchQuery:
      typeof rawEvidence.originSearchQuery === "string" && rawEvidence.originSearchQuery.trim().length > 0
        ? rawEvidence.originSearchQuery.trim()
        : undefined,
    selectedUrl:
      typeof rawEvidence.selectedUrl === "string" && isAllowedHttpUrl(rawEvidence.selectedUrl)
        ? rawEvidence.selectedUrl
        : undefined,
    finalUrl:
      typeof rawEvidence.finalUrl === "string" && isAllowedHttpUrl(rawEvidence.finalUrl)
        ? rawEvidence.finalUrl
        : typeof rawEvidence.url === "string" && isAllowedHttpUrl(rawEvidence.url)
          ? rawEvidence.url
          : undefined,
    sourceFamily: typeof rawEvidence.sourceFamily === "string" ? rawEvidence.sourceFamily.trim() : undefined,
    trustType: typeof rawEvidence.trustType === "string" ? rawEvidence.trustType.trim() : undefined,
    freshnessNeed: typeof rawEvidence.freshnessNeed === "string" ? rawEvidence.freshnessNeed.trim() : undefined,
    candidateIndex: isPositiveInteger(rawEvidence.candidateIndex) ? rawEvidence.candidateIndex : undefined,
    stage: isBrowserToolEvidenceStage(rawEvidence.stage) ? rawEvidence.stage : undefined,
    errorCode: typeof rawEvidence.errorCode === "string" && rawEvidence.errorCode.trim().length > 0 ? rawEvidence.errorCode.trim() : undefined,
    searchQuery: typeof rawEvidence.searchQuery === "string" ? rawEvidence.searchQuery.trim() : undefined,
    searchResults: normalizedSearchResults,
    tabId: isPositiveInteger(rawEvidence.tabId) ? rawEvidence.tabId : undefined,
    url: typeof rawEvidence.url === "string" && isAllowedHttpUrl(rawEvidence.url) ? rawEvidence.url : undefined,
    title: typeof rawEvidence.title === "string" ? rawEvidence.title : undefined,
    text: typeof rawEvidence.text === "string" ? rawEvidence.text.slice(0, 12000) : undefined,
    pageStructure: normalizePageStructure(rawEvidence.pageStructure),
    matchedSections: normalizeRelevantSections(rawEvidence.matchedSections),
    fallbackUsed: typeof rawEvidence.fallbackUsed === "boolean" ? rawEvidence.fallbackUsed : undefined,
    extractionConfidence: normalizeExtractionConfidence(rawEvidence.extractionConfidence),
    metadata: normalizePageMetadata(rawEvidence.metadata),
    sourceClassification: normalizeSourceClassification(rawEvidence.sourceClassification),
    contentType: normalizePageContentType(rawEvidence.contentType),
    detectedBlockers: normalizeStringArray(rawEvidence.detectedBlockers, 12, 80),
    error: typeof rawEvidence.error === "string" ? rawEvidence.error : undefined,
    executeScriptOk: typeof rawEvidence.executeScriptOk === "boolean" ? rawEvidence.executeScriptOk : undefined,
    extractReturned: typeof rawEvidence.extractReturned === "boolean" ? rawEvidence.extractReturned : undefined,
    readyState: typeof rawEvidence.readyState === "string" ? rawEvidence.readyState : undefined,
    textChars: isPositiveInteger(rawEvidence.textChars) ? rawEvidence.textChars : undefined,
    waitedMs: isNonNegativeInteger(rawEvidence.waitedMs) ? rawEvidence.waitedMs : undefined,
    minTextChars: isPositiveInteger(rawEvidence.minTextChars) ? rawEvidence.minTextChars : undefined,
    timeoutMs: isPositiveInteger(rawEvidence.timeoutMs) ? rawEvidence.timeoutMs : undefined,
    stableMs: isNonNegativeInteger(rawEvidence.stableMs) ? rawEvidence.stableMs : undefined,
    reason: typeof rawEvidence.reason === "string" ? rawEvidence.reason : undefined
  };

  return evidence;
}

function inferEvidenceStage(
  call: BrowserToolCall,
  context?: BrowserToolEvidenceContext
): { stage: BrowserToolEvidenceStage } {
  return {
    stage:
      context?.stage ??
      ({
        browser_search: "search",
        browser_open_tab: "open",
        browser_extract_page: "extract",
        browser_wait_for_page_ready: "ready",
        browser_navigate_tab: "navigate",
        browser_close_tab: "close"
      } satisfies Record<BrowserToolName, BrowserToolEvidenceStage>)[call.name]
  };
}

function attachContextToEvidence(
  evidence: BrowserToolEvidence,
  context?: BrowserToolEvidenceContext
): BrowserToolEvidence {
  if (!context) {
    return attachSourceClassification(evidence);
  }

  return attachSourceClassification({
    ...evidence,
    researchPass: context.researchPass ?? evidence.researchPass,
    originSearchQuery: context.originSearchQuery ?? evidence.originSearchQuery,
    selectedUrl:
      typeof context.selectedUrl === "string" && isAllowedHttpUrl(context.selectedUrl)
        ? context.selectedUrl
        : evidence.selectedUrl,
    finalUrl:
      typeof context.finalUrl === "string" && isAllowedHttpUrl(context.finalUrl)
        ? context.finalUrl
        : evidence.finalUrl,
    sourceFamily: context.sourceFamily ?? evidence.sourceFamily,
    trustType: context.trustType ?? evidence.trustType,
    freshnessNeed: context.freshnessNeed ?? evidence.freshnessNeed,
    candidateIndex: context.candidateIndex ?? evidence.candidateIndex,
    stage: context.stage ?? evidence.stage
  }, context);
}

function attachSourceClassification(
  evidence: BrowserToolEvidence,
  context?: BrowserToolEvidenceContext
): BrowserToolEvidence {
  const url = evidence.url ?? evidence.finalUrl ?? evidence.selectedUrl;
  if (!url) {
    return evidence;
  }

  const sourceClassification = classifySourceCandidate({
    title: evidence.title ?? context?.sourceTitle,
    url,
    snippet: context?.sourceSnippet,
    metadata: evidence.metadata,
    sourceFamily: evidence.sourceFamily,
    contentType: evidence.contentType
  });

  return {
    ...evidence,
    sourceClassification
  };
}

function normalizePageStructure(value: unknown): BrowserToolEvidence["pageStructure"] {
  if (!isRecord(value)) {
    return undefined;
  }

  const contentType = normalizePageContentType(value.contentType) ?? "unknown";
  const extractionConfidence = normalizeExtractionConfidence(value.extractionConfidence) ?? "low";

  return {
    title: typeof value.title === "string" ? value.title : undefined,
    url: typeof value.url === "string" && isAllowedHttpUrl(value.url) ? value.url : undefined,
    finalUrl: typeof value.finalUrl === "string" && isAllowedHttpUrl(value.finalUrl) ? value.finalUrl : undefined,
    readyState: typeof value.readyState === "string" ? value.readyState : undefined,
    textChars: isNonNegativeInteger(value.textChars) ? value.textChars : undefined,
    headings: Array.isArray(value.headings)
      ? value.headings
          .flatMap((heading) => {
            if (!isRecord(heading) || !isPositiveInteger(heading.level) || typeof heading.text !== "string") {
              return [];
            }
            const text = heading.text.trim();
            return text ? [{ level: heading.level, text: text.slice(0, 180) }] : [];
          })
          .slice(0, 30)
      : [],
    sectionCandidates: Array.isArray(value.sectionCandidates)
      ? value.sectionCandidates
          .flatMap((section) => {
            if (!isRecord(section) || !isNonNegativeInteger(section.index) || typeof section.preview !== "string") {
              return [];
            }
            return [
              {
                index: section.index,
                heading: typeof section.heading === "string" ? section.heading.slice(0, 180) : undefined,
                selectorHint: typeof section.selectorHint === "string" ? section.selectorHint.slice(0, 120) : undefined,
                textChars: isNonNegativeInteger(section.textChars) ? section.textChars : 0,
                preview: section.preview.slice(0, 300)
              }
            ];
          })
          .slice(0, 12)
      : [],
    links: Array.isArray(value.links)
      ? value.links
          .flatMap((link) => {
            if (!isRecord(link) || typeof link.text !== "string" || typeof link.url !== "string" || !isAllowedHttpUrl(link.url)) {
              return [];
            }
            const text = link.text.trim();
            return text ? [{ text: text.slice(0, 120), url: link.url }] : [];
          })
          .slice(0, 25)
      : [],
    detectedBlockers: normalizeStringArray(value.detectedBlockers, 12, 80),
    contentType,
    extractionConfidence
  };
}

function normalizeRelevantSections(value: unknown): BrowserToolEvidence["matchedSections"] {
  if (!Array.isArray(value)) {
    return undefined;
  }

  return value
    .flatMap((section) => {
      if (!isRecord(section) || typeof section.text !== "string") {
        return [];
      }
      const text = section.text.trim();
      if (!text) {
        return [];
      }
      return [
        {
          heading: typeof section.heading === "string" ? section.heading.slice(0, 180) : undefined,
          matchedTerms: normalizeStringArray(section.matchedTerms, 24, 80),
          text: text.slice(0, 2000),
          textChars: isNonNegativeInteger(section.textChars) ? section.textChars : text.length
        }
      ];
    })
    .slice(0, 8);
}

function normalizePageMetadata(value: unknown): BrowserToolEvidence["metadata"] {
  if (!isRecord(value)) {
    return undefined;
  }

  return {
    canonicalUrl:
      typeof value.canonicalUrl === "string" && isAllowedHttpUrl(value.canonicalUrl) ? value.canonicalUrl : undefined,
    title: normalizeOptionalString(value.title, 240),
    description: normalizeOptionalString(value.description, 500),
    publishedDate: normalizeOptionalString(value.publishedDate, 120),
    modifiedDate: normalizeOptionalString(value.modifiedDate, 120),
    author: normalizeOptionalString(value.author, 160),
    siteName: normalizeOptionalString(value.siteName, 160),
    ogType: normalizeOptionalString(value.ogType, 80)
  };
}

function normalizeSourceClassification(value: unknown): BrowserToolEvidence["sourceClassification"] {
  if (!isRecord(value)) {
    return undefined;
  }

  const sourceType = normalizeSourceCandidateType(value.sourceType);
  const confidence = normalizeExtractionConfidence(value.confidence);
  if (!sourceType || !confidence || typeof value.reason !== "string" || value.reason.trim().length === 0) {
    return undefined;
  }

  return {
    sourceType,
    sourceFamily: normalizeOptionalString(value.sourceFamily, 120),
    confidence,
    reason: value.reason.trim().slice(0, 240)
  };
}

function normalizePageContentType(value: unknown): PageContentType | undefined {
  return value === "article" ||
    value === "docs" ||
    value === "forum" ||
    value === "marketing" ||
    value === "search" ||
    value === "login" ||
    value === "blank" ||
    value === "unknown"
    ? value
    : undefined;
}

function normalizeSourceCandidateType(value: unknown): SourceCandidateType | undefined {
  return value === "official_product" ||
    value === "official_docs" ||
    value === "documentation" ||
    value === "vendor_comparison" ||
    value === "vendor_blog" ||
    value === "independent_comparison" ||
    value === "independent_review" ||
    value === "community_discussion" ||
    value === "technical_blog" ||
    value === "news" ||
    value === "marketplace_review" ||
    value === "github" ||
    value === "unknown"
    ? value
    : undefined;
}

function normalizeExtractionConfidence(value: unknown): BrowserToolEvidence["extractionConfidence"] {
  return value === "high" || value === "medium" || value === "low" ? value : undefined;
}

function normalizeStringArray(value: unknown, maxItems: number, maxChars: number): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .map((item) => item.replace(/\s+/g, " ").trim().slice(0, maxChars))
    .slice(0, maxItems);
}

function normalizeOptionalString(value: unknown, maxChars: number): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized ? normalized.slice(0, maxChars) : undefined;
}

function getErrorCode(error: unknown): string {
  if (error instanceof Error) {
    if (error.name && error.name !== "Error") {
      return error.name;
    }

    return "BROWSER_TOOL_ERROR";
  }

  return "BROWSER_TOOL_ERROR";
}

function isBrowserToolEvidenceStage(value: unknown): value is BrowserToolEvidenceStage {
  return (
    value === "selection" ||
    value === "search" ||
    value === "open" ||
    value === "navigate" ||
    value === "ready" ||
    value === "extract" ||
    value === "close" ||
    value === "other"
  );
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
