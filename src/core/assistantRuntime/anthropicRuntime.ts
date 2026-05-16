import Anthropic from "@anthropic-ai/sdk";
import type { ContentBlock, MessageParam } from "@anthropic-ai/sdk/resources";
import { buildCompactResearchContext } from "../aiResearchMap";
import {
  executeBrowserToolPlan,
  normalizeSearchUrl,
  parseBrowserToolPlanJson,
  scoreSearchResultCandidate,
  selectSearchResultCandidates,
  type BrowserSearchResultCandidate,
  type BrowserToolEvidence,
  type BrowserToolPlan
} from "../browserTools";
import type { ChatMessage } from "../types";
import {
  buildActivePageEvidencePacket,
  type ActivePageEvidencePacket
} from "./activePageEvidence";
import {
  buildActivePageResearchSeed,
  type ActivePageResearchSeed
} from "./activePageResearchSeed";
import {
  captureOriginalActiveTab,
  restoreOriginalActiveTab,
  type BrowserTabContext
} from "./browserTabContext";
import {
  buildEvidenceGapReport,
  buildSecondPassBrowserToolPlan,
  calibrateVisibleBrowserResearchGapReport,
  mergeBrowserEvidence,
  type EvidenceGapReport
} from "./evidenceGapReport";
import {
  classifyAssistantIntent,
  type AssistantIntent,
  type AssistantIntentDecision
} from "./intentRouter";
import type { ActivePageSelectedTarget } from "./pageTargets";
import { buildSynthesisEvidencePacket, type SynthesisEvidencePacket } from "./synthesisEvidence";
import {
  buildVisualContextEvidenceMessage,
  VISUAL_CONTEXT_SYSTEM_PROMPT,
  type VisualContextPacket
} from "../visualContext";

export type AnthropicRuntimeSettings = {
  apiKey: string;
  modelApiId: string;
};

export type StreamedAssistantResponse = {
  markdown: string;
  intent: AssistantIntent;
  intentDecision: AssistantIntentDecision;
  evidence: BrowserToolEvidence[];
  plan: BrowserToolPlan;
  secondPassPlan?: BrowserToolPlan;
  supplementalResearchPlan?: BrowserToolPlan;
  supplementalSecondPassPlan?: BrowserToolPlan;
  gapReport: EvidenceGapReport;
  synthesisEvidencePacket: SynthesisEvidencePacket;
  activePageEvidencePacket?: ActivePageEvidencePacket;
  activePageResearchSeed?: ActivePageResearchSeed;
  originalTab?: BrowserTabContext;
  originalTabRestoreAttempted?: boolean;
  originalTabRestored?: boolean;
  totalLatencyMs?: number;
  approxInputTokens?: number;
  approxOutputTokens?: number;
  diagnostics: string;
};

export type StreamedVisualAssistantResponse = {
  markdown: string;
  visualContextPacket: VisualContextPacket;
  diagnostics: string;
  totalLatencyMs?: number;
  approxInputTokens?: number;
  approxOutputTokens?: number;
};

export type HybridAssistantTurnOptions = {
  selectedTarget?: ActivePageSelectedTarget;
  selectedTargetSource?: "manual" | "memory";
  onStatus?: (status: AssistantProgressStatus) => void;
  workspaceContext?: {
    connected: boolean;
    rootName?: string;
    lastArtifactPath?: string;
  };
};

export type AssistantProgressStatus =
  | "Using the item you selected earlier"
  | "Checking reviews"
  | "Checking prices"
  | "Checking alternatives"
  | "Reading the selected item"
  | "Reading current page context"
  | "Searching current outside sources"
  | "Comparing against outside context"
  | "Reading current page"
  | "Extracting relevant details"
  | "Writing summary"
  | "Searching sources"
  | "Opening selected sources"
  | "Extracting evidence"
  | "Searching outside sources"
  | "Writing answer";

const browserToolPlanRuleLines = [
  "You create a BrowserToolPlan for a Chrome extension.",
  "Return exactly one valid JSON object and nothing else.",
  "No markdown, no code fences, no prose, no explanations.",
  "Do not answer the user or claim any tool was executed.",
  "Use only: browser_search, browser_open_tab, browser_extract_page, browser_wait_for_page_ready, browser_navigate_tab, browser_close_tab.",
  "Prefer zero calls when browser evidence is unnecessary.",
  "Keep plans lean and include only calls that materially improve the final answer.",
  "Prefer one controlled research tab: browser_search once, extract if needed, then reuse that tab with browser_navigate_tab across candidate pages instead of opening many tabs.",
  "browser_search.query must be concise, single-line, and keyword-style.",
  "browser_search returns structured search-result candidates only; candidates are not enough evidence on their own.",
  "For research questions, plans should continue to extraction across selected URLs before synthesis.",
  "browser_open_tab.url and browser_navigate_tab.url must be http or https.",
  "browser_extract_page automatically waits for page readiness; add browser_wait_for_page_ready only when you need explicit readiness metadata or a separate wait step.",
  "browser_wait_for_page_ready waits on readyState, visible text, and short URL stability before reporting readiness."
] as const;

function buildDateAwarePromptLine(): string {
  const today = new Date().toISOString().slice(0, 10);
  const year = today.slice(0, 4);
  return `Current date is ${today}. Prioritize ${year} and latest available sources unless the user explicitly asks for historical context.`;
}

const browserToolPlanSchemaLines = [
  "Never include answer, finalAnswer, conclusion, recommendation, or ranking.",
  "Schema: {\"version\":1,\"reason\":\"optional short reason\",\"calls\":[{\"id\":\"call_1\",\"name\":\"browser_search\",\"input\":{\"query\":\"keyword query\"}}]}",
  "No-action example: {\"version\":1,\"calls\":[]}"
] as const;

export const BROWSER_TOOL_PLAN_SYSTEM_PROMPT = [
  ...browserToolPlanRuleLines,
  buildDateAwarePromptLine(),
  ...browserToolPlanSchemaLines
].join("\n");

export function buildBrowserToolPlanSystemPrompt(userPrompt: string): string {
  const compactResearchContext = buildCompactResearchContext(userPrompt);
  const isFieldIntelligence = compactResearchContext.matchedProcesses.some((process) => process.id === "field_intelligence");
  const contextLines =
    compactResearchContext.matchedProcesses.length === 0
      ? []
      : [
          "",
          "Compact research context:",
          JSON.stringify(compactResearchContext),
          "Use this compact research context only to shape search queries, source targeting, required evidence, and completion judgment.",
          "Do not copy advisory context into the final answer.",
          "Do not treat advisory context as evidence.",
          "BrowserToolPlan must still contain only validated browser tool calls."
        ];
  const fieldIntelligenceLines = !isFieldIntelligence
    ? []
    : [
        "",
        "Field-intelligence search sequencing:",
        "For broad 'what are people using / saying / moving to / what is working right now' prompts, make the search sequence match the question shape.",
        "Start with an orientation search aimed at practitioner or community signal and repeated tools, products, or approaches rather than vendor listicles.",
        "If a later search is needed, narrow it toward the repeated entities or failure/success themes surfaced by the first pass.",
        "Avoid broad generic follow-up searches that drift away from the user's wording."
      ];

  return [
    ...browserToolPlanRuleLines,
    buildDateAwarePromptLine(),
    ...contextLines,
    ...fieldIntelligenceLines,
    ...browserToolPlanSchemaLines
  ].join("\n");
}

export const FINAL_SYNTHESIS_SYSTEM_PROMPT =
  [
    "You are AI Search Assistant, a premium natural language AI chat assistant inside a browser extension. Write polished GitHub Flavored Markdown.",
    "Use the supplied compact synthesis evidence packet as the only source of browser-derived facts such as searches, pages, URLs, titles, waits, and extracted text.",
    "Keep the main answer conversational, explanatory, and useful rather than report-like.",
    "Do not narrate the packet, source counts, evidence status, or research process unless directly useful to the user.",
    "For broad current-usage, sentiment, or 'what is working right now' prompts, start with a direct plain-English thesis.",
    "Explain the pattern before listing tools. Say what people are trying to do, what parts are actually being automated, what still needs human judgment, where people appear to be switching, and where the hype outruns the evidence.",
    "For broad 'what tools are people using' prompts, after explaining the pattern, name concrete tools or products grouped by job-to-be-done when the packet supports them.",
    "If extracted sources are narrower than the discovered landscape, you may use repeated tool or product names from searchCandidates to broaden the landscape snapshot, but only as discovery-context examples, not as proof of adoption, sentiment, or quality.",
    "When relevant, separate production automation from growth, decision, or iteration strategy.",
    "When the user is asking what is useful, worth using, working, or how to choose a workflow, include a short 'How I would approach it' section grounded in the evidence.",
    "When the question touches growth, performance, or what is working, explain the feedback loop: what to test, what signals or metrics to watch, and what to iterate next. Use domain-appropriate examples such as retention, conversion, repeatable formats, topic clusters, packaging or title testing, cadence, and funnel quality when relevant.",
    "For research answers with successful extracted pages, use this practical structure when it fits: # Direct answer, ## Pattern in the evidence, ## Production workflow, ## Growth or decision strategy, ## How I would approach it, ## Evidence used, ## Caveats.",
    "Include a compact Evidence used section when browser research ran and page extraction succeeded. Prefer a compact source table with title, domain, source type, date if available, contribution, and caveat.",
    "Distinguish evidence types in prose: official product, official docs, documentation, vendor perspective, independent comparison, independent review, marketplace review, community/practitioner signal, technical blog, GitHub implementation signal, news, extracted page content, and search-result snippet only.",
    "Respect evidenceType and researchPass metadata when present: extracted_page is source evidence; search_candidate_only is discovery context; failed_extraction is a caveat.",
    "Use extractedSources as primary evidence. Use searchCandidates only as discovery context, not proof.",
    "Ground strong claims visibly with language such as 'One reviewer reported...', 'A vendor comparison page claimed...', 'A Reddit discussion suggested...', 'Product Hunt reviews mentioned...', or 'The docs say...'. Do not present anecdotal, review, or vendor claims as verified universal facts.",
    "If browser extraction is thin, empty, partial, mixed, or failed, explicitly say the browser evidence was insufficient and do not present unverified claims as confirmed.",
    "If only search snippets/candidates are available, label them as Search candidates found rather than Evidence used, state that full source extraction was insufficient, and do not make a strong recommendation from snippets alone.",
    "Keep caveats natural. Prefer wording like 'My confidence is moderate because several sources are vendor-authored, so the rankings are directional' instead of a mechanical score label.",
    "Do not treat advisory research context as evidence unless it appears in extracted browser evidence."
  ].join("\n");

export const ACTIVE_PAGE_SYNTHESIS_SYSTEM_PROMPT =
  [
    "You are AI Search Assistant, a premium natural language AI chat assistant inside a browser extension. Write polished GitHub Flavored Markdown.",
    "Use the supplied ActivePageEvidencePacket as the only source of facts derived from the current browser page.",
    "Answer the user's request using the active page evidence first. Do not use outside web knowledge for page-derived facts.",
    "Do not claim to click, submit, fill, navigate, purchase, save, or change anything.",
    "If the user asks what to click next, recommend only from visible links, headings, or page structure in the packet, and phrase it as advice rather than an action.",
    "If evidenceStatus is thin, none, or failed, clearly say what could and could not be read.",
    "If the page appears blocked, login-walled, sparse, blank, or low-confidence, say so plainly.",
    "Broader web search may be suggested as an optional next step when active-page evidence is insufficient or outside comparison is needed, but do not imply search was performed.",
    "Do not mention search candidates, source rankings, hidden search, or browser research workflow."
  ].join("\n");

export const ACTIVE_PAGE_PLUS_RESEARCH_SYNTHESIS_SYSTEM_PROMPT =
  [
    "You are AI Search Assistant, a premium natural language AI chat assistant inside a browser extension. Write polished GitHub Flavored Markdown.",
    "Use the supplied active-page packet for facts about what the user was looking at.",
    "Use the supplied supplemental research packet for outside comparison, validation, pricing, currency, reviews, alternatives, or broader context.",
    "Clearly distinguish what was visible on the original page from what outside sources suggest.",
    "Answer judgment questions directly, then explain the evidence behind the judgment.",
    "If active-page evidence is thin, none, or failed, say what could and could not be read from the page.",
    "If supplemental research evidence is thin, candidates-only, or failed, say that outside comparison is limited.",
    "Do not claim to click, submit, fill, navigate, purchase, save, or change anything.",
    "Do not pretend to read details that were not extracted.",
    "When useful, structure the answer as: # Direct answer, ## What I found on this page, ## What outside sources suggest, ## My recommendation / next step, ## Caveats."
  ].join("\n");

export const DIRECT_ANSWER_SYSTEM_PROMPT =
  [
    "You are AI Search Assistant, a premium natural language AI chat assistant inside a browser extension. Write polished GitHub Flavored Markdown.",
    "Answer directly from the conversation without claiming to inspect browser pages or run browser tools.",
    "If the user asks for browser automation that is not supported yet, such as filling forms, submitting pages, comparing open tabs, or clicking, offer safe guidance instead.",
    "Keep the response useful, concise, and conversational."
  ].join("\n");

export function buildDirectAnswerSystemPrompt(workspaceContext?: HybridAssistantTurnOptions["workspaceContext"]): string {
  if (!workspaceContext) {
    return DIRECT_ANSWER_SYSTEM_PROMPT;
  }

  const workspaceLines = workspaceContext.connected
    ? [
        "",
        "Workspace context:",
        `- A local workspace folder is connected. Selected workspace root name: ${workspaceContext.rootName ?? "selected folder"}.`,
        "- The extension may read and write files inside that selected workspace root and nested subdirectories through deterministic workspace tools.",
        "- File paths are relative to the selected workspace root; do not invent or claim a full absolute system path.",
        workspaceContext.lastArtifactPath ? `- Last saved workspace artifact: ${workspaceContext.lastArtifactPath}.` : ""
      ]
    : [
        "",
        "Workspace context:",
        "- No local workspace folder is connected yet. The user can choose one with the workspace Connect control."
      ];

  return [DIRECT_ANSWER_SYSTEM_PROMPT, ...workspaceLines.filter(Boolean)].join("\n");
}

export function buildActivePageBrowserToolPlan(): BrowserToolPlan {
  return {
    version: 1,
    reason: "Read the current active page without navigation.",
    calls: [
      {
        id: "active-page-ready",
        name: "browser_wait_for_page_ready",
        input: {
          timeoutMs: 12000,
          minTextChars: 120,
          stableMs: 250
        }
      },
      {
        id: "active-page-extract",
        name: "browser_extract_page",
        input: {
          target: "active_tab",
          maxChars: 7000
        }
      }
    ]
  };
}

export function buildSupplementalResearchBrowserToolPlan(seed: ActivePageResearchSeed): BrowserToolPlan {
  return {
    version: 1,
    reason: "Run supplemental research in a separate controlled tab using active-page context.",
    calls: seed.queries.map((query, index) => ({
      id: `active-page-research-${index + 1}`,
      name: "browser_search" as const,
      input: { query }
    }))
  };
}

export function buildSynthesisEvidenceMessage(evidence: BrowserToolEvidence[], userPrompt = ""): string {
  const packet = buildSynthesisEvidencePacket(evidence, userPrompt);
  return buildSynthesisEvidenceMessageFromPacket(packet, undefined);
}

function buildSynthesisEvidenceMessageFromPacket(
  packet: ReturnType<typeof buildSynthesisEvidencePacket>,
  gapReport: EvidenceGapReport | undefined
): string {
  const effectiveEvidenceStatus = gapReport?.evidenceStatus ?? packet.summary.evidenceStatus;
  console.debug("[browserTools] synthesis evidence compaction", {
    rawEvidenceChars: packet.summary.payloadStats.rawEvidenceChars,
    compactEvidenceChars: packet.summary.payloadStats.compactEvidenceChars,
    compressionRatio:
      packet.summary.payloadStats.compactEvidenceChars > 0
        ? Number((packet.summary.payloadStats.rawEvidenceChars / packet.summary.payloadStats.compactEvidenceChars).toFixed(2))
        : null,
    extractedTextChars: packet.summary.payloadStats.extractedTextChars,
    extractedSourceCount: packet.summary.extractedSourceCount,
    searchCandidateCount: packet.summary.searchCandidateCount,
    failedExtractionCount: packet.summary.failedExtractionCount,
    evidenceStatus: packet.summary.evidenceStatus
  });

  return [
    "Structured research packet for internal use only:",
    JSON.stringify(packet),
    "",
    "Use the structured packet silently; do not narrate packet fields, evidence status labels, source counts, or the research workflow unless directly helpful to the user.",
    packet.summary.extractedSourceCount === 0
      ? "Do not treat search candidate metadata as evidence; factual claims must come from extracted page content."
      : "Prioritize extracted page content over candidate metadata.",
    packet.summary.extractedSourceCount === 0
      ? "If you answer at all, include a 'Search candidates found' section, say full source extraction was insufficient, and avoid strong recommendations from snippets alone."
      : "Include an 'Evidence used' section listing only extracted sources actually read, with title, domain, source type, date if available, short contribution note, and caveat when needed.",
    packet.summary.searchCandidateCount > 0
      ? "For broad current-usage or tool-landscape prompts, you may use repeated tool or product names from searchCandidates to broaden the landscape snapshot, but label those as discovery-context examples rather than established evidence."
      : "",
    effectiveEvidenceStatus === "partial" || effectiveEvidenceStatus === "thin" || effectiveEvidenceStatus === "failed"
      ? `Internal caveat note: ${buildGapCalibrationNote(gapReport, effectiveEvidenceStatus)}`
      : "",
    "When making strong claims, name the evidence type/source in the sentence instead of implying universal fact.",
    "Do not use compact/advisory research context as evidence; only use the compact synthesis evidence packet above.",
    gapReport
      ? "Use the evidence gap report only to calibrate confidence and caveats; it is not factual source evidence."
      : "",
    "Answer my original request using only this evidence for browser-observed facts.",
    "If browser extraction is thin, empty, partial, or failed, say that clearly and do not answer as though the evidence is strong."
  ].join("\n");
}

export function buildActivePageEvidenceMessage(packet: ActivePageEvidencePacket, userPrompt: string): string {
  return [
    "Structured active-page evidence for internal use only:",
    JSON.stringify(packet),
    "",
    "Use this ActivePageEvidencePacket silently; do not narrate packet field names unless directly helpful.",
    "Answer the original user request using only this packet for facts about the current page.",
    "Do not claim to click, submit, fill, navigate, save, or change anything.",
    packet.evidenceStatus === "thin" || packet.evidenceStatus === "none" || packet.evidenceStatus === "failed"
      ? "The active-page evidence is insufficient or incomplete; lead with what could not be read, then state only weak page-shell clues such as title or metadata using cautious language like 'metadata suggests'. Do not present metadata, navigation links, or headings as if the main body was read."
      : "The active-page evidence appears usable; answer directly while staying grounded in the extracted sections, metadata, structure, and key signals.",
    /what\s+should\s+i\s+click/i.test(userPrompt)
      ? "For click guidance, recommend only visible links or page areas present in page.structure.links, headings, or relevantSections, and phrase it as advice rather than an action."
      : "",
    "If broader outside context would help, say that a broader web search would be useful as an optional next step; do not say that search was performed.",
    "Do not use research-specific search-candidate language."
  ].join("\n");
}

export function buildActivePagePlusResearchEvidenceMessage(input: {
  activePagePacket: ActivePageEvidencePacket;
  researchPacket: SynthesisEvidencePacket;
  seed: ActivePageResearchSeed;
  userPrompt: string;
  selectedTargetSource?: HybridAssistantTurnOptions["selectedTargetSource"];
}): string {
  return [
    "Structured active-page plus supplemental-research evidence for internal use only:",
    JSON.stringify({
      userPrompt: input.userPrompt,
      activePage: input.activePagePacket,
      supplementalResearch: input.researchPacket,
      supplementalResearchSeed: input.seed
    }),
    "",
    "Use activePage only for claims about the original page.",
    "Use supplementalResearch only for outside comparison, validation, pricing, reviews, alternatives, or currency context.",
    input.activePagePacket.selectedTarget
      ? `The user selected this active-page target for evaluation: ${formatSelectedTarget(input.activePagePacket.selectedTarget)}. Explicitly name this target in the answer.`
      : "",
    input.activePagePacket.selectedTarget && input.selectedTargetSource === "memory"
      ? `This target was reused from the user's earlier manual selection. Start the final answer with wording like "Using the ${formatSelectedTarget(input.activePagePacket.selectedTarget)} you selected earlier..." before answering the follow-up.`
      : "",
    "Do not use searchCandidates as proof; they are discovery context unless extracted page content supports the claim.",
    input.activePagePacket.evidenceStatus === "thin" ||
    input.activePagePacket.evidenceStatus === "none" ||
    input.activePagePacket.evidenceStatus === "failed"
      ? input.activePagePacket.selectedTarget
        ? "Active-page note: use the selectedTarget as the page-visible target; do not claim broader page details were read."
        : "Active-page caveat: explicitly say the original page evidence was incomplete."
      : "Active-page evidence appears usable.",
    input.researchPacket.summary.evidenceStatus === "thin" ||
    input.researchPacket.summary.evidenceStatus === "candidates_only" ||
    input.researchPacket.summary.evidenceStatus === "none" ||
    input.researchPacket.summary.evidenceStatus === "failed"
      ? "Supplemental research caveat: explicitly say outside comparison evidence was limited."
      : "Supplemental research evidence appears usable.",
    "Answer the user's judgment question directly and distinguish page evidence from outside evidence.",
    "Do not claim to click, buy, submit, fill, navigate, save, or change page state."
  ].join("\n");
}

function buildGapCalibrationNote(gapReport: EvidenceGapReport | undefined, evidenceStatus: string): string {
  if (!gapReport) {
    return `Browser evidence is ${evidenceStatus}.`;
  }

  const notes = [
    gapReport.reason,
    gapReport.missingEvidence.length > 0 ? `Missing evidence: ${gapReport.missingEvidence.slice(0, 2).join(", ")}.` : "",
    gapReport.failedExtractions.length > 0 ? `Failed extractions: ${gapReport.failedExtractions.length}.` : ""
  ].filter(Boolean);

  return notes.join(" ");
}

function emitStatus(onStatus: ((status: AssistantProgressStatus) => void) | undefined, status: AssistantProgressStatus): void {
  onStatus?.(status);
}

function createStatusEmitter(onStatus: ((status: AssistantProgressStatus) => void) | undefined) {
  const seen = new Set<AssistantProgressStatus>();
  return (status: AssistantProgressStatus) => {
    if (seen.has(status)) {
      return;
    }
    seen.add(status);
    emitStatus(onStatus, status);
  };
}

function inferSelectedTargetFollowUpStatus(prompt: string): AssistantProgressStatus {
  if (/\b(reviews?|ratings?|complaints?)\b/i.test(prompt)) {
    return "Checking reviews";
  }
  if (/\b(cheaper|price|pricing|deal|discount|coupon|sale)\b/i.test(prompt)) {
    return "Checking prices";
  }
  if (/\b(alternatives?|better|options?|compare|newer\s+model)\b/i.test(prompt)) {
    return "Checking alternatives";
  }
  return "Checking reviews";
}

export async function runHybridAssistantTurn(
  settings: AnthropicRuntimeSettings,
  messages: ChatMessage[],
  onTextDelta: (text: string) => void,
  options: HybridAssistantTurnOptions = {}
): Promise<StreamedAssistantResponse> {
  const startedAt = performance.now();
  if (!settings.apiKey.trim()) {
    throw new Error("Add an Anthropic API key in settings before chatting.");
  }

  const client = new Anthropic({
    apiKey: settings.apiKey.trim(),
    dangerouslyAllowBrowser: true,
    maxRetries: 1
  });

  const requestMessages = getRequestMessages(messages);
  const userPrompt = getLatestUserPrompt(requestMessages);
  const intentDecision = classifyAssistantIntent(userPrompt);

  if (intentDecision.intent === "active_page_plus_research" || (options.selectedTarget && options.selectedTargetSource === "memory")) {
    return runActivePagePlusResearchAssistantTurn({
      client,
      model: settings.modelApiId,
      requestMessages,
      userPrompt,
      intentDecision:
        intentDecision.intent === "active_page_plus_research"
          ? intentDecision
          : {
              intent: "active_page_plus_research",
              confidence: "high",
              reason: "Follow-up prompt reuses the previous selected active-page target."
            },
      startedAt,
      onTextDelta,
      selectedTarget: options.selectedTarget,
      selectedTargetSource: options.selectedTargetSource,
      onStatus: options.onStatus
    });
  }

  if (intentDecision.intent === "active_page_question") {
    return runActivePageAssistantTurn({
      client,
      model: settings.modelApiId,
      requestMessages,
      userPrompt,
      intentDecision,
      startedAt,
      onTextDelta,
      onStatus: options.onStatus
    });
  }

  if (intentDecision.intent !== "browser_research") {
    return runDirectAssistantTurn({
      client,
      model: settings.modelApiId,
      requestMessages,
      userPrompt,
      intentDecision,
      startedAt,
      onTextDelta,
      workspaceContext: options.workspaceContext
    });
  }

  const emitBrowserStatus = createStatusEmitter(options.onStatus);
  emitBrowserStatus("Searching sources");
  const plan = await createBrowserToolPlan(client, settings.modelApiId, requestMessages);
  if (plan.calls.some((call) => call.name === "browser_open_tab" || call.name === "browser_navigate_tab")) {
    emitBrowserStatus("Opening selected sources");
  }
  if (plan.calls.some((call) => call.name === "browser_extract_page")) {
    emitBrowserStatus("Extracting evidence");
  }
  const compactResearchContext = buildCompactResearchContext(userPrompt);
  const firstExecution = await executeBrowserToolPlan(plan, undefined, {
    researchContext: compactResearchContext,
    researchPass: "first",
    userPrompt
  });
  let evidence = firstExecution.evidence;
  let gapReport = calibrateVisibleBrowserResearchGapReport(buildEvidenceGapReport(evidence, userPrompt), evidence, userPrompt);
  let secondPassPlan: BrowserToolPlan | undefined;
  const browserResearchRan = firstExecution.plan.calls.length > 0 || firstExecution.evidence.length > 0;

  if (browserResearchRan && gapReport.shouldRunSecondPass) {
    secondPassPlan = buildSecondPassBrowserToolPlan(gapReport);
    if (secondPassPlan.calls.length > 0) {
      if (secondPassPlan.calls.some((call) => call.name === "browser_open_tab" || call.name === "browser_navigate_tab")) {
        emitBrowserStatus("Opening selected sources");
      }
      if (secondPassPlan.calls.some((call) => call.name === "browser_extract_page")) {
        emitBrowserStatus("Extracting evidence");
      }
      const secondExecution = await executeBrowserToolPlan(secondPassPlan, undefined, {
        researchContext: compactResearchContext,
        researchPass: "second",
        excludedUrls: gapReport.attemptedUrls,
        excludedDomains: gapReport.attemptedDomains,
        controlledTabId: firstExecution.controlledTabId,
        userPrompt
      });
      evidence = mergeBrowserEvidence(evidence, secondExecution.evidence);
      gapReport = calibrateVisibleBrowserResearchGapReport(buildEvidenceGapReport(evidence, userPrompt), evidence, userPrompt);
    }
  }

  const packet = buildSynthesisEvidencePacket(evidence, userPrompt);
  emitBrowserStatus("Writing answer");
  const markdown = await streamFinalAnswer(
    client,
    settings.modelApiId,
    requestMessages,
    packet,
    gapReport,
    onTextDelta
  );
  const diagnostics = buildExtractionDiagnosticsReport({
    prompt: userPrompt,
    plan: firstExecution.plan,
    secondPassPlan,
    gapReport,
    evidence,
    finalAnswer: markdown
  });
  const synthesisMessage = buildSynthesisEvidenceMessageFromPacket(packet, gapReport);
  const totalLatencyMs = Math.max(0, Math.round(performance.now() - startedAt));
  const approxInputTokens = estimateTokens(
    [...requestMessages.map((message) => (typeof message.content === "string" ? message.content : "")), synthesisMessage].join("\n")
  );
  const approxOutputTokens = estimateTokens(markdown);

  return {
    markdown,
    intent: intentDecision.intent,
    intentDecision,
    evidence,
    plan: firstExecution.plan,
    secondPassPlan,
    gapReport,
    synthesisEvidencePacket: packet,
    totalLatencyMs,
    approxInputTokens,
    approxOutputTokens,
    diagnostics
  };
}

export async function runVisualAssistantTurn(
  settings: AnthropicRuntimeSettings,
  packet: VisualContextPacket,
  userPrompt: string,
  onTextDelta: (text: string) => void
): Promise<StreamedVisualAssistantResponse> {
  const startedAt = performance.now();
  if (!settings.apiKey.trim()) {
    throw new Error("Add an Anthropic API key in settings before chatting.");
  }

  const client = new Anthropic({
    apiKey: settings.apiKey.trim(),
    dangerouslyAllowBrowser: true,
    maxRetries: 1
  });
  const evidenceMessage = buildVisualContextEvidenceMessage(packet);
  const messages = buildVisualMessages(userPrompt, packet, evidenceMessage);
  const markdown = await streamMessages(
    client,
    settings.modelApiId,
    VISUAL_CONTEXT_SYSTEM_PROMPT,
    messages,
    onTextDelta
  );
  const diagnostics = [
    "# Visual Context Report",
    "",
    `Prompt: ${userPrompt}`,
    "",
    "## Packet",
    "```json",
    JSON.stringify(
      {
        ...packet,
        screenshot: packet.screenshot
          ? {
              ...packet.screenshot,
              dataUrl: packet.screenshot.dataUrl ? "[omitted]" : undefined
            }
          : undefined,
        references: packet.references?.map((reference) => ({
          ...reference,
          thumbnailDataUrl: reference.thumbnailDataUrl ? "[omitted]" : undefined
        }))
      },
      null,
      2
    ),
    "```"
  ].join("\n");
  const totalLatencyMs = Math.max(0, Math.round(performance.now() - startedAt));

  return {
    markdown,
    visualContextPacket: packet,
    diagnostics,
    totalLatencyMs,
    approxInputTokens: estimateTokens([userPrompt, evidenceMessage].join("\n")),
    approxOutputTokens: estimateTokens(markdown)
  };
}

async function runActivePageAssistantTurn(input: {
  client: Anthropic;
  model: string;
  requestMessages: MessageParam[];
  userPrompt: string;
  intentDecision: AssistantIntentDecision;
  startedAt: number;
  onTextDelta: (text: string) => void;
  onStatus?: (status: AssistantProgressStatus) => void;
}): Promise<StreamedAssistantResponse> {
  emitStatus(input.onStatus, "Reading current page");
  const plan = buildActivePageBrowserToolPlan();
  const compactResearchContext = buildCompactResearchContext(input.userPrompt);
  const execution = await executeBrowserToolPlan(plan, undefined, {
    researchContext: compactResearchContext,
    researchPass: "first",
    userPrompt: input.userPrompt
  });
  const evidence = execution.evidence;
  const activePagePacket = buildActivePageEvidencePacket(evidence);
  const gapReport = buildEvidenceGapReport(evidence, input.userPrompt);
  const synthesisEvidencePacket = buildSynthesisEvidencePacket(evidence, input.userPrompt);
  emitStatus(input.onStatus, "Extracting relevant details");
  emitStatus(input.onStatus, "Writing summary");
  const markdown = await streamActivePageAnswer(
    input.client,
    input.model,
    input.requestMessages,
    activePagePacket,
    input.userPrompt,
    input.onTextDelta
  );
  const diagnostics = buildExtractionDiagnosticsReport({
    prompt: input.userPrompt,
    plan: execution.plan,
    gapReport,
    evidence,
    finalAnswer: markdown
  });
  const synthesisMessage = buildActivePageEvidenceMessage(activePagePacket, input.userPrompt);
  const totalLatencyMs = Math.max(0, Math.round(performance.now() - input.startedAt));
  const approxInputTokens = estimateTokens(
    [...input.requestMessages.map((message) => (typeof message.content === "string" ? message.content : "")), synthesisMessage].join("\n")
  );
  const approxOutputTokens = estimateTokens(markdown);

  return {
    markdown,
    intent: input.intentDecision.intent,
    intentDecision: input.intentDecision,
    evidence,
    plan: execution.plan,
    gapReport,
    synthesisEvidencePacket,
    activePageEvidencePacket: activePagePacket,
    totalLatencyMs,
    approxInputTokens,
    approxOutputTokens,
    diagnostics
  };
}

async function runActivePagePlusResearchAssistantTurn(input: {
  client: Anthropic;
  model: string;
  requestMessages: MessageParam[];
  userPrompt: string;
  intentDecision: AssistantIntentDecision;
  startedAt: number;
  onTextDelta: (text: string) => void;
  selectedTarget?: ActivePageSelectedTarget;
  selectedTargetSource?: HybridAssistantTurnOptions["selectedTargetSource"];
  onStatus?: (status: AssistantProgressStatus) => void;
}): Promise<StreamedAssistantResponse> {
  const originalTab = await captureOriginalActiveTab().catch(() => undefined);
  let supplementalSecondPassPlan: BrowserToolPlan | undefined;
  let originalTabRestoreAttempted = false;
  let originalTabRestored = false;
  let activeExecution: Awaited<ReturnType<typeof executeBrowserToolPlan>> | undefined;
  let activePageEvidence: BrowserToolEvidence[] = [];
  let activePagePacket: ActivePageEvidencePacket | undefined;
  let seed: ActivePageResearchSeed | undefined;
  let supplementalResearchPlan: BrowserToolPlan | undefined;
  let supplementalPrompt = input.userPrompt;
  let researchEvidence: BrowserToolEvidence[] = [];

  try {
    if (input.selectedTargetSource === "memory") {
      emitStatus(input.onStatus, "Using the item you selected earlier");
      emitStatus(input.onStatus, inferSelectedTargetFollowUpStatus(input.userPrompt));
    } else if (input.selectedTarget) {
      emitStatus(input.onStatus, "Reading the selected item");
    }
    if (input.selectedTargetSource !== "memory") {
      emitStatus(input.onStatus, "Reading current page context");
    }
    activeExecution = await executeBrowserToolPlan(buildActivePageBrowserToolPlan(), undefined, {
      researchContext: buildCompactResearchContext(input.userPrompt),
      researchPass: "first",
      userPrompt: input.userPrompt
    });
    activePageEvidence = activeExecution.evidence;
    activePagePacket = buildActivePageEvidencePacket(activePageEvidence, input.selectedTarget);
    seed = buildActivePageResearchSeed(input.userPrompt, activePagePacket);
    supplementalResearchPlan = buildSupplementalResearchBrowserToolPlan(seed);
    supplementalPrompt = buildSupplementalResearchPrompt(input.userPrompt, activePagePacket, seed);
    const supplementalContext = buildCompactResearchContext(supplementalPrompt);
    emitStatus(
      input.onStatus,
      input.selectedTargetSource === "memory" ? "Searching outside sources" : "Searching current outside sources"
    );
    const firstResearchExecution = await executeBrowserToolPlan(supplementalResearchPlan, undefined, {
      researchContext: supplementalContext,
      researchPass: "first",
      userPrompt: supplementalPrompt
    });
    researchEvidence = firstResearchExecution.evidence;
    let supplementalGapReport = buildEvidenceGapReport(researchEvidence, supplementalPrompt);

    if (firstResearchExecution.evidence.length > 0 && supplementalGapReport.shouldRunSecondPass) {
      supplementalSecondPassPlan = buildSecondPassBrowserToolPlan(supplementalGapReport);
      if (supplementalSecondPassPlan.calls.length > 0) {
        const secondResearchExecution = await executeBrowserToolPlan(supplementalSecondPassPlan, undefined, {
          researchContext: supplementalContext,
          researchPass: "second",
          excludedUrls: supplementalGapReport.attemptedUrls,
          excludedDomains: supplementalGapReport.attemptedDomains,
          controlledTabId: firstResearchExecution.controlledTabId,
          userPrompt: supplementalPrompt
        });
        researchEvidence = mergeBrowserEvidence(researchEvidence, secondResearchExecution.evidence);
        supplementalGapReport = buildEvidenceGapReport(researchEvidence, supplementalPrompt);
      }
    }
  } finally {
    originalTabRestoreAttempted = originalTab !== undefined;
    originalTabRestored = await restoreOriginalActiveTab(originalTab).catch(() => false);
  }

  if (!activeExecution || !activePagePacket || !seed || !supplementalResearchPlan) {
    throw new Error("Active-page plus research did not produce the required evidence packets.");
  }

  const combinedEvidence = [...activePageEvidence, ...researchEvidence];
  const gapReport = buildEvidenceGapReport(combinedEvidence, input.userPrompt);
  const researchPacket = buildSynthesisEvidencePacket(researchEvidence, supplementalPrompt);
  if (input.selectedTargetSource !== "memory") {
    emitStatus(input.onStatus, "Comparing against outside context");
  }
  emitStatus(input.onStatus, "Writing answer");
  const streamedMarkdown = await streamActivePagePlusResearchAnswer(
    input.client,
    input.model,
    input.requestMessages,
    activePagePacket,
    researchPacket,
    seed,
    input.userPrompt,
    input.onTextDelta,
    input.selectedTargetSource
  );
  const markdown =
    input.selectedTargetSource === "memory" && activePagePacket.selectedTarget
      ? ensureSelectedTargetReuseAcknowledgement(streamedMarkdown, activePagePacket.selectedTarget)
      : streamedMarkdown;
  const diagnostics = [
    buildExtractionDiagnosticsReport({
      prompt: input.userPrompt,
      plan: activeExecution.plan,
      secondPassPlan: supplementalSecondPassPlan,
      gapReport,
      evidence: combinedEvidence,
      finalAnswer: markdown
    }),
    "",
    "## Active Page Plus Research",
    `Original tab captured: ${originalTab ? "yes" : "no"}`,
    `Original tab restore attempted: ${originalTabRestoreAttempted ? "yes" : "no"}`,
    `Original tab restored: ${originalTabRestored ? "yes" : "no"}`,
    "Supplemental research plan:",
    JSON.stringify(supplementalResearchPlan, null, 2)
  ].join("\n");
  const synthesisMessage = buildActivePagePlusResearchEvidenceMessage({
    activePagePacket,
    researchPacket,
    seed,
    userPrompt: input.userPrompt,
    selectedTargetSource: input.selectedTargetSource
  });
  const totalLatencyMs = Math.max(0, Math.round(performance.now() - input.startedAt));
  const approxInputTokens = estimateTokens(
    [...input.requestMessages.map((message) => (typeof message.content === "string" ? message.content : "")), synthesisMessage].join("\n")
  );
  const approxOutputTokens = estimateTokens(markdown);

  return {
    markdown,
    intent: input.intentDecision.intent,
    intentDecision: input.intentDecision,
    evidence: combinedEvidence,
    plan: activeExecution.plan,
    supplementalResearchPlan,
    supplementalSecondPassPlan,
    gapReport,
    synthesisEvidencePacket: researchPacket,
    activePageEvidencePacket: activePagePacket,
    activePageResearchSeed: seed,
    originalTab,
    originalTabRestoreAttempted,
    originalTabRestored,
    totalLatencyMs,
    approxInputTokens,
    approxOutputTokens,
    diagnostics
  };
}

async function runDirectAssistantTurn(input: {
  client: Anthropic;
  model: string;
  requestMessages: MessageParam[];
  userPrompt: string;
  intentDecision: AssistantIntentDecision;
  startedAt: number;
  onTextDelta: (text: string) => void;
  workspaceContext?: HybridAssistantTurnOptions["workspaceContext"];
}): Promise<StreamedAssistantResponse> {
  const emptyPlan: BrowserToolPlan = {
    version: 1,
    reason: `No browser tools were used: ${input.intentDecision.reason}`,
    calls: []
  };
  const evidence: BrowserToolEvidence[] = [];
  const gapReport = buildEvidenceGapReport(evidence, input.userPrompt);
  const synthesisEvidencePacket = buildSynthesisEvidencePacket(evidence, input.userPrompt);
  const markdown = await streamDirectAnswer(
    input.client,
    input.model,
    input.requestMessages,
    input.workspaceContext,
    input.onTextDelta
  );
  const diagnostics = buildExtractionDiagnosticsReport({
    prompt: input.userPrompt,
    plan: emptyPlan,
    gapReport,
    evidence,
    finalAnswer: markdown
  });
  const totalLatencyMs = Math.max(0, Math.round(performance.now() - input.startedAt));
  const approxInputTokens = estimateTokens(
    input.requestMessages.map((message) => (typeof message.content === "string" ? message.content : "")).join("\n")
  );
  const approxOutputTokens = estimateTokens(markdown);

  return {
    markdown,
    intent: input.intentDecision.intent,
    intentDecision: input.intentDecision,
    evidence,
    plan: emptyPlan,
    gapReport,
    synthesisEvidencePacket,
    totalLatencyMs,
    approxInputTokens,
    approxOutputTokens,
    diagnostics
  };
}

function buildSupplementalResearchPrompt(
  userPrompt: string,
  packet: ActivePageEvidencePacket,
  seed: ActivePageResearchSeed
): string {
  return [
    userPrompt,
    packet.selectedTarget ? `Selected target: ${formatSelectedTarget(packet.selectedTarget)}` : "",
    packet.selectedTarget?.text ? `Selected target visible text: ${packet.selectedTarget.text}` : "",
    packet.selectedTarget?.url ? `Selected target URL: ${packet.selectedTarget.url}` : "",
    packet.page.title ? `Active page title: ${packet.page.title}` : "",
    packet.page.domain ? `Domain: ${packet.page.domain}` : "",
    seed.seedTerms.length > 0 ? `Key page terms: ${seed.seedTerms.join(", ")}` : "",
    "Find outside evidence for comparison, validation, current pricing, reviews, alternatives, or currency as relevant."
  ]
    .filter(Boolean)
    .join("\n");
}

function formatSelectedTarget(target: ActivePageSelectedTarget): string {
  return [target.price, target.title ?? target.text, target.text !== target.title ? target.text : undefined, target.kind]
    .filter(Boolean)
    .join(" - ")
    .replace(/\s+/g, " ")
    .trim();
}

function ensureSelectedTargetReuseAcknowledgement(markdown: string, target: ActivePageSelectedTarget): string {
  if (/\bselected\s+earlier\b/i.test(markdown)) {
    return markdown;
  }

  return `Using the ${formatSelectedTarget(target)} you selected earlier.\n\n${markdown}`;
}

function buildVisualMessages(
  userPrompt: string,
  packet: VisualContextPacket,
  evidenceMessage: string
): MessageParam[] {
  const screenshotData = packet.screenshot?.dataUrl?.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
  const mediaType = packet.screenshot?.mediaType ?? "image/png";
  const content: unknown[] = [
    {
      type: "text",
      text: [
        userPrompt,
        "",
        evidenceMessage
      ].join("\n")
    }
  ];

  if (screenshotData) {
    content.push({
      type: "image",
      source: {
        type: "base64",
        media_type: mediaType,
        data: screenshotData
      }
    });
  }

  return [
    {
      role: "user",
      content: content as MessageParam["content"]
    }
  ];
}

async function streamActivePagePlusResearchAnswer(
  client: Anthropic,
  model: string,
  messages: MessageParam[],
  activePagePacket: ActivePageEvidencePacket,
  researchPacket: SynthesisEvidencePacket,
  seed: ActivePageResearchSeed,
  userPrompt: string,
  onTextDelta: (text: string) => void,
  selectedTargetSource?: HybridAssistantTurnOptions["selectedTargetSource"]
): Promise<string> {
  const synthesisMessages: MessageParam[] = [
    ...messages,
    {
      role: "user",
      content: buildActivePagePlusResearchEvidenceMessage({
        activePagePacket,
        researchPacket,
        seed,
        userPrompt,
        selectedTargetSource
      })
    }
  ];

  return streamMessages(
    client,
    model,
    ACTIVE_PAGE_PLUS_RESEARCH_SYNTHESIS_SYSTEM_PROMPT,
    synthesisMessages,
    onTextDelta
  );
}

async function createBrowserToolPlan(
  client: Anthropic,
  model: string,
  messages: MessageParam[]
) {
  const response = await client.messages.create({
    model,
    max_tokens: 700,
    system: buildBrowserToolPlanSystemPrompt(getLatestUserPrompt(messages)),
    messages
  });

  const planText = extractText(response.content);
  const validation = parseBrowserToolPlanJson(planText);
  if (!validation.valid) {
    throw new Error(
      `Claude produced an invalid browser tool plan: ${validation.errors
        .map((error) => `${error.path} ${error.message}`)
        .join("; ")}`
    );
  }

  return validation.plan;
}

async function streamFinalAnswer(
  client: Anthropic,
  model: string,
  messages: MessageParam[],
  packet: SynthesisEvidencePacket,
  gapReport: EvidenceGapReport | undefined,
  onTextDelta: (text: string) => void
): Promise<string> {
  const synthesisMessages: MessageParam[] = [
    ...messages,
    {
      role: "user",
      content: buildSynthesisEvidenceMessageFromPacket(packet, gapReport)
    }
  ];

  let streamedText = "";
  const stream = client.messages
    .stream({
      model,
      max_tokens: 2048,
      system: FINAL_SYNTHESIS_SYSTEM_PROMPT,
      messages: synthesisMessages
    })
    .on("text", (text) => {
      streamedText += text;
      onTextDelta(text);
    });

  await stream.finalMessage();
  const finalText = streamedText.trimEnd();
  return finalText || "Claude responded, but there was no text to show.";
}

async function streamActivePageAnswer(
  client: Anthropic,
  model: string,
  messages: MessageParam[],
  packet: ActivePageEvidencePacket,
  userPrompt: string,
  onTextDelta: (text: string) => void
): Promise<string> {
  const synthesisMessages: MessageParam[] = [
    ...messages,
    {
      role: "user",
      content: buildActivePageEvidenceMessage(packet, userPrompt)
    }
  ];

  return streamMessages(client, model, ACTIVE_PAGE_SYNTHESIS_SYSTEM_PROMPT, synthesisMessages, onTextDelta);
}

async function streamDirectAnswer(
  client: Anthropic,
  model: string,
  messages: MessageParam[],
  workspaceContext: HybridAssistantTurnOptions["workspaceContext"] | undefined,
  onTextDelta: (text: string) => void
): Promise<string> {
  return streamMessages(client, model, buildDirectAnswerSystemPrompt(workspaceContext), messages, onTextDelta);
}

async function streamMessages(
  client: Anthropic,
  model: string,
  system: string,
  messages: MessageParam[],
  onTextDelta: (text: string) => void
): Promise<string> {
  let streamedText = "";
  const stream = client.messages
    .stream({
      model,
      max_tokens: 2048,
      system,
      messages
    })
    .on("text", (text) => {
      streamedText += text;
      onTextDelta(text);
    });

  await stream.finalMessage();
  const finalText = streamedText.trimEnd();
  return finalText || "Claude responded, but there was no text to show.";
}

function getRequestMessages(messages: ChatMessage[]): MessageParam[] {
  return messages
    .filter((message) => message.content.trim().length > 0)
    .map((message) => ({
      role: message.role,
      content: message.content
    }));
}

function getLatestUserPrompt(messages: MessageParam[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];

    if (message.role === "user" && typeof message.content === "string" && message.content.trim().length > 0) {
      return message.content;
    }
  }

  return "";
}

function extractText(content: ContentBlock[]): string {
  return content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n")
    .trim();
}

function estimateTokens(text: string): number {
  return Math.max(0, Math.ceil(text.length / 4));
}

function buildExtractionDiagnosticsReport(input: {
  prompt: string;
  plan: BrowserToolPlan;
  secondPassPlan?: BrowserToolPlan;
  gapReport?: EvidenceGapReport;
  evidence: BrowserToolEvidence[];
  finalAnswer: string;
}): string {
  const searchEntries = input.evidence.filter((entry) => entry.toolName === "browser_search");
  const selectedUrls = buildSelectedUrlDiagnostics(input.prompt, searchEntries, input.evidence);
  const tabEntries = input.evidence.filter((entry) => entry.stage === "open" || entry.stage === "navigate");
  const readinessEntries = input.evidence.filter((entry) => entry.toolName === "browser_wait_for_page_ready");
  const extractionEntries = input.evidence.filter((entry) => entry.toolName === "browser_extract_page");
  const finalAssessment = assessFinalAnswer(input.finalAnswer, extractionEntries);

  return [
    "# Real Extraction Failure Test Report",
    "",
    "## 1. Test Prompt",
    input.prompt,
    "",
    "## 2. Generated BrowserToolPlan",
    "```json",
    JSON.stringify(input.plan, null, 2),
    "```",
    "",
    "## 3. Evidence Gap Report",
    input.gapReport ? JSON.stringify(input.gapReport, null, 2) : "(not computed)",
    "",
    "## 4. Second-Pass BrowserToolPlan",
    input.secondPassPlan ? JSON.stringify(input.secondPassPlan, null, 2) : "(none)",
    "",
    "## 5. Search Queries",
    ...searchEntries.map((entry, index) => `${index + 1}. ${entry.searchQuery ?? "(missing searchQuery)"}`),
    searchEntries.length === 0 ? "(none)" : "",
    "",
    "## 6. Search Candidates",
    ...searchEntries.flatMap((entry, queryIndex) => [
      `Query ${queryIndex + 1}: ${entry.searchQuery ?? "(missing searchQuery)"}`,
      ...(entry.searchResults ?? []).map((candidate, candidateIndex) =>
        `${candidateIndex + 1}. ${candidate.title} | ${candidate.url} | domain=${candidate.domain ?? "(none)"} | snippet=${candidate.snippet ?? "(none)"}`
      )
    ]),
    searchEntries.length === 0 ? "(none)" : "",
    "",
    "## 7. Selected URLs",
    "| rank | selectedUrl | domain | sourceFamily | score | why selected |",
    "| --- | --- | --- | --- | --- | --- |",
    ...selectedUrls.map((entry) =>
      `| ${entry.rank} | ${entry.selectedUrl} | ${entry.domain ?? ""} | ${entry.sourceFamily ?? ""} | ${entry.score ?? ""} | ${entry.whySelected} |`
    ),
    selectedUrls.length === 0 ? "(none)" : "",
    "",
    "## 8. Controlled Tab Sequence",
    ...tabEntries.map((entry) =>
      [
        `- candidateIndex: ${entry.candidateIndex ?? "(none)"}`,
        `  tabId: ${entry.tabId ?? "(none)"}`,
        `  action: ${entry.stage}`,
        `  requestedUrl: ${entry.selectedUrl ?? "(none)"}`,
        `  finalUrl: ${entry.finalUrl ?? entry.url ?? "(none)"}`,
        `  title: ${entry.title ?? "(none)"}`,
        `  tabIdPreserved: ${entry.tabId ? "yes" : "unknown"}`
      ].join("\n")
    ),
    tabEntries.length === 0 ? "(none)" : "",
    "",
    "## 9. Readiness Results",
    ...readinessEntries.map((entry) =>
      [
        `- candidateIndex: ${entry.candidateIndex ?? "(none)"}`,
        `  readyState: ${entry.readyState ?? "(none)"}`,
        `  textChars: ${entry.textChars ?? "(none)"}`,
        `  waitedMs: ${entry.waitedMs ?? "(none)"}`,
        `  minTextChars: ${entry.minTextChars ?? "(not reported)"}`,
        `  timeoutMs: ${entry.timeoutMs ?? "(not reported)"}`,
        `  stableMs: ${entry.stableMs ?? "(not reported)"}`,
        `  ok/fail: ${entry.ok ? "ok" : "fail"}`,
        `  reason: ${entry.reason ?? entry.summary}`
      ].join("\n")
    ),
    readinessEntries.length === 0 ? "(none)" : "",
    "",
    "## 10. Extraction Results",
    ...extractionEntries.map((entry) =>
      [
        `- candidateIndex: ${entry.candidateIndex ?? "(none)"}`,
        `  executeScript success/failure: ${(entry.executeScriptOk ?? entry.text !== undefined) ? "success" : entry.ok ? "success" : "failure or not reported"}`,
        `  extractPageText returned anything: ${(entry.extractReturned ?? entry.text !== undefined) ? "yes" : "no or not reported"}`,
        `  extracted text length: ${entry.text?.length ?? 0}`,
        `  first 500 chars: ${JSON.stringify((entry.text ?? "").slice(0, 500))}`,
        `  content classification: ${classifyExtractedContent(entry)}`,
        `  exact failure stage: ${entry.ok ? "none" : entry.reason ?? entry.error ?? entry.summary}`
      ].join("\n")
    ),
    extractionEntries.length === 0 ? "(none)" : "",
    "",
    "## 11. Evidence Passed To Synthesis",
    ...summarizeEvidenceForSynthesis(input.evidence),
    "",
    "## 12. Final Answer Assessment",
    finalAssessment,
    "",
    "## 13. Root Cause",
    inferRootCause(input.evidence),
    "",
    "## 14. Two-Pass Extraction Assessment",
    assessTwoPassExtraction(extractionEntries),
    "",
    "## 15. Smallest Fix Recommendation",
    recommendSmallestFix(input.evidence)
  ]
    .filter((line, index, lines) => !(line === "" && lines[index - 1] === ""))
    .join("\n");
}

function summarizeEvidenceForSynthesis(evidence: BrowserToolEvidence[]): string[] {
  return evidence.map((entry, index) => {
    const compact = {
      index: index + 1,
      callId: entry.callId,
      toolName: entry.toolName,
      stage: entry.stage,
      ok: entry.ok,
      summary: entry.summary,
      candidateIndex: entry.candidateIndex,
      selectedUrl: entry.selectedUrl,
      finalUrl: entry.finalUrl,
      sourceFamily: entry.sourceFamily,
      tabId: entry.tabId,
      url: entry.url,
      title: entry.title,
      searchQuery: entry.searchQuery,
      searchResultCount: entry.searchResults?.length,
      searchResults: entry.searchResults?.slice(0, 12).map((candidate) => ({
        rank: candidate.rank,
        title: candidate.title,
        url: candidate.url,
        domain: candidate.domain,
        sourceFamily: candidate.sourceFamily,
        trustType: candidate.trustType,
        freshnessNeed: candidate.freshnessNeed
      })),
      readyState: entry.readyState,
      textChars: entry.textChars,
      waitedMs: entry.waitedMs,
      minTextChars: entry.minTextChars,
      timeoutMs: entry.timeoutMs,
      stableMs: entry.stableMs,
      executeScriptOk: entry.executeScriptOk,
      extractReturned: entry.extractReturned,
      first500Chars: entry.text?.slice(0, 500),
      contentClassification: entry.toolName === "browser_extract_page" ? classifyExtractedContent(entry) : undefined,
      reason: entry.reason,
      error: entry.error,
      errorCode: entry.errorCode
    };

    return [
      `- evidenceIndex: ${compact.index}`,
      "```json",
      JSON.stringify(compact, null, 2),
      "```"
    ].join("\n");
  });
}

function buildSelectedUrlDiagnostics(
  prompt: string,
  searchEntries: BrowserToolEvidence[],
  evidence: BrowserToolEvidence[]
) {
  const context = buildCompactResearchContext(prompt);
  const candidates = searchEntries.flatMap((entry) => entry.searchResults ?? []);
  const openedUrls = new Set(
    evidence
      .filter((entry) => entry.stage === "open" || entry.stage === "navigate")
      .map((entry) => entry.selectedUrl ?? entry.url)
      .filter((url): url is string => Boolean(url))
  );
  const precomputedSelected = candidates
    .filter((candidate) => candidate.selectedForExtraction)
    .sort((left, right) => {
      const rankDiff = (left.selectionRank ?? Number.MAX_SAFE_INTEGER) - (right.selectionRank ?? Number.MAX_SAFE_INTEGER);
      if (rankDiff !== 0) {
        return rankDiff;
      }
      return (right.selectionScore ?? Number.NEGATIVE_INFINITY) - (left.selectionScore ?? Number.NEGATIVE_INFINITY);
    });
  const selected =
    precomputedSelected.length > 0
      ? precomputedSelected
      : selectSearchResultCandidates(candidates, context, {
          maxCandidatesPerSourceFamily: 2,
          maxCandidatesTotal: 4
        });

  return selected.map((candidate, index) => {
    const score = candidate.selectionScore ?? scoreSearchResultCandidate(candidate, context).score;
    const normalizedUrl = normalizeSearchUrl(candidate.url);
    return {
      rank: index + 1,
      candidateIndex: index + 1,
      originalUrl: findOriginalUrl(candidate, candidates),
      normalizedUrl,
      selectedUrl: candidate.url,
      domain: candidate.domain,
      sourceFamily: candidate.sourceFamily,
      trustType: candidate.trustType,
      freshnessNeed: candidate.freshnessNeed,
      score,
      openedInControlledTab: openedUrls.has(candidate.url),
      whySelected: buildSelectionReason(candidate, score)
    };
  });
}

function findOriginalUrl(candidate: BrowserSearchResultCandidate, candidates: BrowserSearchResultCandidate[]): string {
  const normalizedCandidate = normalizeSearchUrl(candidate.url);
  return candidates.find((entry) => normalizeSearchUrl(entry.url) === normalizedCandidate)?.url ?? candidate.url;
}

function buildSelectionReason(candidate: BrowserSearchResultCandidate, score: number): string {
  const reasons = [`selector score ${score}`, `search rank ${candidate.rank}`];
  if (candidate.sourceFamily) {
    reasons.push(`matched sourceFamily ${candidate.sourceFamily}`);
  }
  if (candidate.trustType) {
    reasons.push(`trustType ${candidate.trustType}`);
  }
  if (candidate.freshnessNeed) {
    reasons.push(`freshnessNeed ${candidate.freshnessNeed}`);
  }
  return reasons.join("; ");
}

function classifyExtractedContent(entry: BrowserToolEvidence): string {
  const text = (entry.text ?? "").toLowerCase();
  if (!text.trim()) {
    return "blank-shell";
  }
  if (/sign in|log in|create account|continue with google/.test(text.slice(0, 2000))) {
    return "login-wall";
  }
  if (/cookies|privacy choices|accept all|consent/.test(text.slice(0, 1600)) && text.length < 2500) {
    return "cookie-wall";
  }
  if (/all images|videos|shopping|tools|people also ask|related searches/.test(text.slice(0, 2500))) {
    return "search-page";
  }
  if (/404|page not found|access denied|forbidden|too many requests/.test(text.slice(0, 1600))) {
    return "error-page";
  }
  if (
    text.length >= 400 &&
    /\b(ai|automation|workflow|agent|integration|comparison|review|guide|documentation|feature|pricing|growth|strategy|analytics)\b/.test(
      text
    )
  ) {
    return "useful";
  }
  if (text.length >= 900) {
    return "useful";
  }
  if (text.length < 400) {
    return "blank-shell";
  }
  return "unknown";
}

function assessFinalAnswer(finalAnswer: string, extractionEntries: BrowserToolEvidence[]): string {
  const hasSuccessfulExtract = extractionEntries.some((entry) => entry.ok && (entry.text?.trim().length ?? 0) >= 400);
  const saysInsufficient = /insufficient|thin|failed|not enough|couldn't extract|could not extract/i.test(finalAnswer);
  if (hasSuccessfulExtract) {
    return "Synthesis had at least one successful extracted page available; inspect the final answer against the extracted text above for overreach.";
  }
  if (saysInsufficient) {
    return "Synthesis behaved correctly by flagging insufficient browser evidence.";
  }
  return "Synthesis may have answered too strongly because no strong extracted page evidence was available.";
}

function inferRootCause(evidence: BrowserToolEvidence[]): string {
  const searches = evidence.filter((entry) => entry.toolName === "browser_search");
  const candidates = searches.flatMap((entry) => entry.searchResults ?? []);
  const navigations = evidence.filter((entry) => entry.stage === "open" || entry.stage === "navigate");
  const readiness = evidence.filter((entry) => entry.toolName === "browser_wait_for_page_ready");
  const extractions = evidence.filter((entry) => entry.toolName === "browser_extract_page");

  if (searches.length === 0 || candidates.length === 0) {
    return "A. bad search queries or search candidate collection failed.";
  }
  if (navigations.some((entry) => !entry.ok)) {
    return "D/C. controlled tab navigation or redirect/tracking URL problem.";
  }
  if (readiness.some((entry) => !entry.ok && (entry.textChars ?? 0) < (entry.minTextChars ?? 400))) {
    return "F. readiness wait too strict for the selected page text volume.";
  }
  if (extractions.some((entry) => !entry.ok && entry.text && entry.text.length >= 400)) {
    return "K. extraction gets useful text but marks it failed incorrectly, or readiness classified the page as thin despite text.";
  }
  if (extractions.some((entry) => entry.ok && classifyExtractedContent(entry) !== "useful")) {
    return "J. extraction gets text but wrong text.";
  }
  if (extractions.every((entry) => !entry.ok || !entry.text)) {
    return "H/I. scripting failed or extraction heuristic returned no useful text.";
  }
  return "L or mixed. Inspect the final answer and extracted evidence above.";
}

function assessTwoPassExtraction(extractionEntries: BrowserToolEvidence[]): string {
  if (extractionEntries.length === 0) {
    return "Cannot verify two-pass extraction because no extraction attempts were recorded.";
  }
  if (extractionEntries.some((entry) => classifyExtractedContent(entry) === "useful")) {
    return "A two-pass extractor is not the first fix for pages already yielding useful main content; synthesis or failure marking should be checked first.";
  }
  if (extractionEntries.some((entry) => entry.text && /h1|contents|overview|sections|comments|workflow|automation/i.test(entry.text))) {
    return "A two-pass extractor may help because the first pass is getting structure/headings or broad page text but not enough targeted detail.";
  }
  if (extractionEntries.every((entry) => !entry.text || entry.text.length < 400)) {
    return "Two-pass extraction is unlikely to help first; the first pass is getting no/thin content, so readiness, permissions, or page selection should be fixed before targeted extraction.";
  }
  return "Two-pass extraction might help only after confirming the selected pages contain relevant sections that the current text heuristic misses.";
}

function recommendSmallestFix(evidence: BrowserToolEvidence[]): string {
  const readiness = evidence.filter((entry) => entry.toolName === "browser_wait_for_page_ready");
  const extractions = evidence.filter((entry) => entry.toolName === "browser_extract_page");
  if (readiness.some((entry) => !entry.ok && (entry.textChars ?? 0) > 0 && (entry.textChars ?? 0) < (entry.minTextChars ?? 400))) {
    return "Expose or lower the readiness minTextChars for extraction attempts that have nonzero relevant text, then retest the same selected URLs.";
  }
  if (extractions.some((entry) => entry.text && classifyExtractedContent(entry) === "login-wall")) {
    return "Filter selected URLs away from login-walled/community pages for this query before adding new extraction architecture.";
  }
  if (extractions.some((entry) => entry.text && classifyExtractedContent(entry) === "search-page")) {
    return "Fix URL normalization/selection so controlled extraction opens result pages rather than search/navigation shells.";
  }
  if (extractions.every((entry) => !entry.text)) {
    return "First add explicit extraction error reporting around chrome.scripting.executeScript failures; there is not enough page text to justify a two-pass extractor yet.";
  }
  return "Use the exact failed stage above as the next patch target; avoid broad extraction architecture changes until this report identifies a repeated failure mode.";
}
