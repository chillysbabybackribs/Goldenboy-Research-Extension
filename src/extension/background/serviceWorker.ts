import {
  BROWSER_TOOL_MESSAGE_TYPE,
  type BrowserToolCall,
  type BrowserToolEvidence,
  classifySourceCandidate,
  type BrowserToolRuntimeRequest,
  type BrowserToolRuntimeResponse,
  type PageMetadata,
  type PageStructure,
  type RelevantSection
} from "../../core/browserTools";
import { type BrowserSearchResultCandidate } from "../../core/browserTools/types";
import { validateBrowserToolCall } from "../../core/browserTools/validation";
import { BROWSER_TAB_CONTEXT_MESSAGE_TYPE } from "../../core/assistantRuntime/browserTabContext";
import {
  TARGET_CONFIRMATION_MESSAGE_TYPE,
  type PageTargetCandidate,
  type TargetConfirmationRequest,
  type TargetConfirmationRuntimeRequest,
  type TargetConfirmationRuntimeResponse
} from "../../core/assistantRuntime/pageTargets";
import {
  VISUAL_CONTEXT_MESSAGE_TYPE,
  type ComponentInspectionPacket,
  type ComputedStyleSnapshot,
  type VisualBox,
  type VisualContextPacket,
  type VisualContextRuntimeRequest,
  type VisualContextRuntimeResponse,
  type VisualDomSnapshot,
  type VisualElementSnapshot,
  type VisualScopeDensity,
  type VisualSelectionTarget,
  type VisualAncestorCandidate,
  type VisualSelectedScope
} from "../../core/visualContext";
import {
  activateTab,
  captureVisualScreenshot,
  createTab,
  executeScriptWithResult,
  getActiveTabId,
  getTab,
  removeTab,
  updateTab,
  waitForTabLoad
} from "./chromeRuntime";
import {
  buildGoogleSearchUrl,
  extractSearchResults,
  fetchGoogleSearchResults,
  isSafeSearchResultUrl,
  normalizeCandidateDomain,
  type SearchResultCandidate
} from "./search";
import {
  resolveReadinessOptions,
  waitForPageReady
} from "./pageReadiness";

const DEFAULT_SEARCH_RESULT_LIMIT = 12;
const DEFAULT_RELEVANT_SECTION_MAX_CHARS = 4500;

type RelevantSectionsResult = {
  title?: string;
  url?: string;
  matchedSections: RelevantSection[];
  fallbackUsed?: boolean;
  extractionConfidence: "high" | "medium" | "low";
};

type PageExtractionSnapshot = {
  title: string;
  url: string;
  text: string;
  textChars: number;
  pageStructure: PageStructure;
  metadata: PageMetadata;
};

type VisualPageSnapshot = {
  title: string;
  url: string;
  viewport: VisualContextPacket["page"]["viewport"];
  dom: VisualDomSnapshot;
};

type VisualSelectionOverlayResult = {
  selectedElement?: VisualElementSnapshot;
  visualTarget?: VisualSelectionTarget;
  componentInspection?: ComponentInspectionPacket;
};

type BrowserTabContextRuntimeRequest =
  | {
      type: typeof BROWSER_TAB_CONTEXT_MESSAGE_TYPE;
      action: "capture_active_tab";
    }
  | {
      type: typeof BROWSER_TAB_CONTEXT_MESSAGE_TYPE;
      action: "restore_tab";
      tabId: number;
      windowId?: number;
    };

type TargetOverlayResult = {
  selectedCandidateId?: string;
  selectedTarget?: PageTargetCandidate;
  cancelled?: boolean;
};

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {
    // Older Chrome versions may not support this behavior. The manifest side panel still works.
  });
});

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (isBrowserTabContextRuntimeRequest(message)) {
    void executeBrowserTabContextAction(message)
      .then((response) => {
        sendResponse(response);
      })
      .catch((error) => {
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : "Unknown browser tab context runtime error."
        });
      });

    return true;
  }

  if (isVisualContextRuntimeRequest(message)) {
    void executeVisualContextAction(message)
      .then((packet) => {
        sendResponse({
          ok: true,
          packet
        } satisfies VisualContextRuntimeResponse);
      })
      .catch((error) => {
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : "Unknown visual context runtime error."
        } satisfies VisualContextRuntimeResponse);
      });

    return true;
  }

  if (!isBrowserToolRuntimeRequest(message)) {
    if (!isTargetConfirmationRuntimeRequest(message)) {
      return false;
    }

    void executeTargetConfirmationAction(message)
      .then((response) => {
        sendResponse(response);
      })
      .catch((error) => {
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : "Unknown target confirmation runtime error."
        } satisfies TargetConfirmationRuntimeResponse);
      });

    return true;
  }

  void executeBrowserTool(message.call)
    .then((evidence) => {
      sendResponse({
        ok: true,
        evidence
      } satisfies BrowserToolRuntimeResponse);
    })
    .catch((error) => {
      sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : "Unknown browser tool runtime error."
      } satisfies BrowserToolRuntimeResponse);
    });

  return true;
});

async function executeTargetConfirmationAction(
  request: TargetConfirmationRuntimeRequest
): Promise<TargetConfirmationRuntimeResponse> {
  const tabId = await getActiveTabId();

  if (request.action === "inspect_active_page_targets") {
    const candidates = await executeTargetCandidateScript(tabId);
    return {
      ok: true,
      candidates
    };
  }

  if (request.action === "clear_target_overlay") {
    await executeClearTargetOverlayScript(tabId).catch(() => undefined);
    return {
      ok: true
    };
  }

  const result = await executeTargetOverlayScript(tabId, request.request, request.timeoutMs ?? 45000);
  const response: Extract<TargetConfirmationRuntimeResponse, { ok: true }> = {
    ok: true,
    selectedCandidateId: result.selectedCandidateId,
    cancelled: result.cancelled
  };
  if (result.selectedTarget) {
    response.selectedTarget = result.selectedTarget;
  }
  return response;
}

async function executeBrowserTabContextAction(request: BrowserTabContextRuntimeRequest) {
  if (request.action === "capture_active_tab") {
    const tabId = await getActiveTabId();
    const tab = await getTab(tabId);
    return {
      ok: true,
      tab: {
        tabId,
        windowId: tab.windowId,
        url: tab.url,
        title: tab.title
      }
    };
  }

  await activateTab(request.tabId, request.windowId);
  return {
    ok: true,
    restored: true
  };
}

async function executeVisualContextAction(request: VisualContextRuntimeRequest): Promise<VisualContextPacket> {
  const tabId = await getActiveTabId();
  const tab = await getTab(tabId);
  const caveats: string[] = [];
  const pageSnapshot = await executeVisualPageSnapshotScript(tabId);
  const selection =
    request.action === "select_visual_element"
      ? await executeVisualElementSelectionScript(tabId, request.timeoutMs ?? 45000)
      : undefined;
  const screenshot = request.includeScreenshot === false
    ? undefined
    : await captureVisualScreenshot(tab.windowId, pageSnapshot.viewport.width, pageSnapshot.viewport.height).catch((error) => {
        caveats.push(error instanceof Error ? error.message : "Screenshot capture failed.");
        return undefined;
      });

  if (request.action === "select_visual_element" && !selection?.visualTarget) {
    caveats.push("No selected element was captured.");
  }
  if (!pageSnapshot.dom || pageSnapshot.dom.elementCount === 0) {
    caveats.push("No visible UI elements were captured from the page.");
  }

  return {
    id: `visual-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    capturedAt: new Date().toISOString(),
    intent: request.intent,
    page: {
      tabId,
      windowId: tab.windowId,
      url: pageSnapshot.url || tab.url,
      title: pageSnapshot.title || tab.title,
      viewport: pageSnapshot.viewport
    },
    screenshot,
    selectedElement: selection?.selectedElement,
    visualTarget: selection?.visualTarget,
    componentInspection: selection?.componentInspection
      ? {
          ...selection.componentInspection,
          visual: {
            ...selection.componentInspection.visual,
            viewportScreenshotAvailable: Boolean(screenshot)
          }
        }
      : undefined,
    dom: pageSnapshot.dom,
    references: request.references,
    caveats
  };
}

export async function executeBrowserTool(call: BrowserToolCall): Promise<BrowserToolEvidence> {
  const validationErrors = validateBrowserToolCall(call);
  if (validationErrors.length > 0) {
    throw new Error(validationErrors.map((error) => `${error.path} ${error.message}`).join("; "));
  }

  switch (call.name) {
    case "browser_search":
      return searchBrowser(call);
    case "browser_open_tab":
      return openBrowserTab(call);
    case "browser_extract_page":
      return extractBrowserPage(call);
    case "browser_wait_for_page_ready":
      return waitForBrowserPageReady(call);
    case "browser_navigate_tab":
      return navigateBrowserTab(call);
    case "browser_close_tab":
      return closeBrowserTab(call);
  }
}

async function searchBrowser(call: Extract<BrowserToolCall, { name: "browser_search" }>) {
  const query = call.input.query.trim();
  const searchUrl = buildGoogleSearchUrl(query, DEFAULT_SEARCH_RESULT_LIMIT);
  const searchNotes: string[] = [];
  let searchResults = await fetchGoogleSearchResults(query, DEFAULT_SEARCH_RESULT_LIMIT).catch((error) => {
    searchNotes.push(error instanceof Error ? error.message : "Background search failed.");
    return [];
  });

  if (searchResults.length === 0) {
    const fallbackResults = await collectSearchResultsFromHiddenTab(searchUrl, DEFAULT_SEARCH_RESULT_LIMIT).catch((error) => {
      searchNotes.push(error instanceof Error ? error.message : "Hidden SERP fallback failed.");
      return [];
    });
    if (fallbackResults.length > 0) {
      searchNotes.push("Background parser found no candidates; used hidden SERP tab fallback.");
      searchResults = fallbackResults;
    }
  }

  const normalizedResults: BrowserSearchResultCandidate[] = searchResults
    .filter((result) => isSafeSearchResultUrl(result.url))
    .map((result) => ({
      ...result,
      domain: normalizeCandidateDomain(result.url)
    }));

  return {
    callId: call.id,
    toolName: call.name,
    ok: true,
    summary: `Collected ${normalizedResults.length} structured search candidates for "${query}".`,
    searchQuery: query,
    searchResults: normalizedResults,
    url: searchUrl,
    title: "Background Google Search",
    reason: searchNotes.length > 0 ? searchNotes.join(" ") : undefined
  } satisfies BrowserToolEvidence;
}

async function collectSearchResultsFromHiddenTab(searchUrl: string, maxResults: number): Promise<SearchResultCandidate[]> {
  const tab = await createTab(searchUrl, false);
  if (tab.id === undefined) {
    throw new Error("Chrome did not provide a tab id for hidden search fallback.");
  }

  try {
    await waitForTabLoad(tab.id);
    return await executeSearchResultScript(tab.id, maxResults);
  } finally {
    await removeTab(tab.id).catch(() => undefined);
  }
}

async function openBrowserTab(call: Extract<BrowserToolCall, { name: "browser_open_tab" }>) {
  const active = call.input.active ?? true;
  const tab = await createTab(call.input.url, active);
  const loadedTab = await waitForTabLoad(tab.id);

  return {
    callId: call.id,
    toolName: call.name,
    ok: true,
    summary: active ? "Opened a visible browser tab." : "Opened a background browser tab.",
    tabId: loadedTab.id,
    url: loadedTab.url ?? call.input.url,
    title: loadedTab.title
  } satisfies BrowserToolEvidence;
}

async function waitForBrowserPageReady(call: Extract<BrowserToolCall, { name: "browser_wait_for_page_ready" }>) {
  const tabId = await resolveTabId(call.input.tabId);
  const result = await waitForPageReady(tabId, call.input);

  return {
    callId: call.id,
    toolName: call.name,
    ok: result.ok,
    summary: result.ok ? `Page became ready after ${result.waitedMs}ms.` : "Page did not become ready before timeout.",
    tabId: result.tabId,
    url: result.url,
    title: result.title,
    readyState: result.readyState,
    textChars: result.textChars,
    waitedMs: result.waitedMs,
    minTextChars: result.minTextChars,
    timeoutMs: result.timeoutMs,
    stableMs: result.stableMs,
    reason: result.reason
  } satisfies BrowserToolEvidence;
}

async function navigateBrowserTab(call: Extract<BrowserToolCall, { name: "browser_navigate_tab" }>) {
  const tabId = await resolveTabId(call.input.tabId);
  const tab = await updateTab(tabId, call.input.url);
  const loadedTab = await waitForTabLoad(tab.id);

  return {
    callId: call.id,
    toolName: call.name,
    ok: true,
    summary: "Navigated the controlled browser tab.",
    tabId: loadedTab.id,
    url: loadedTab.url ?? call.input.url,
    title: loadedTab.title
  } satisfies BrowserToolEvidence;
}

async function extractBrowserPage(call: Extract<BrowserToolCall, { name: "browser_extract_page" }>) {
  const tabId = await resolveTabId(call.input.tabId);
  const tab = await getTab(tabId);
  const maxChars = call.input.maxChars ?? 6000;
  const targetTerms = normalizeTargetTerms(call.input.targetTerms ?? []);
  const readinessOptions = resolveReadinessOptions(call.input.readiness);
  const readiness = await waitForPageReady(tabId, call.input.readiness ?? {}).catch((error) => ({
    ok: false,
    tabId,
    url: tab.url ?? "",
    title: tab.title,
    readyState: undefined,
    textChars: undefined,
    waitedMs: 0,
    minTextChars: readinessOptions.minTextChars,
    timeoutMs: readinessOptions.timeoutMs,
    stableMs: readinessOptions.stableMs,
    reason: error instanceof Error ? error.message : "Page readiness failed before extraction."
  }));
  const snapshot = await executePageSnapshotScript(tabId, maxChars);
  const url = snapshot.url || readiness.url || tab.url;
  const title = snapshot.title || readiness.title || tab.title;
  const pageStructure = {
    ...snapshot.pageStructure,
    title: snapshot.pageStructure.title ?? title,
    url: snapshot.pageStructure.url ?? url,
    finalUrl: snapshot.pageStructure.finalUrl ?? url
  };
  const metadata = snapshot.metadata;
  const sectionMaxChars = Math.min(maxChars, DEFAULT_RELEVANT_SECTION_MAX_CHARS);
  const relevantSections = shouldSkipRelevantSectionExtraction(pageStructure)
    ? ({
        title,
        url,
        matchedSections: [],
        fallbackUsed: true,
        extractionConfidence: "low" as const
      } satisfies RelevantSectionsResult)
    : await executeRelevantSectionsScript(
        tabId,
        targetTerms,
        pageStructure.headings.map((heading) => heading.text),
        sectionMaxChars
      ).catch(() => ({
        title,
        url,
        matchedSections: [],
        fallbackUsed: true,
        extractionConfidence: "low" as const
      }));
  const textChars = snapshot.textChars;
  const thinReason =
    readiness.reason ??
    (textChars < readiness.minTextChars
      ? `Extracted text remained below ${readiness.minTextChars} characters.`
      : undefined);
  const sourceClassification = classifySourceCandidate({
    title,
    url: url || tab.url || "",
    metadata,
    contentType: pageStructure.contentType
  });
  const extractionConfidence = mergeExtractionConfidence(
    pageStructure.extractionConfidence,
    relevantSections.extractionConfidence,
    textChars,
    pageStructure.detectedBlockers
  );

  if (!readiness.ok || textChars < readiness.minTextChars) {
    return {
      callId: call.id,
      toolName: call.name,
      ok: false,
      summary: "Page extraction produced thin or unready evidence.",
      tabId,
      url,
      title,
      text: snapshot.text,
      pageStructure,
      matchedSections: relevantSections.matchedSections,
      fallbackUsed: relevantSections.fallbackUsed ?? relevantSections.matchedSections.length === 0,
      extractionConfidence,
      metadata,
      sourceClassification,
      contentType: pageStructure.contentType,
      detectedBlockers: pageStructure.detectedBlockers,
      executeScriptOk: true,
      extractReturned: true,
      readyState: readiness.readyState,
      textChars,
      waitedMs: readiness.waitedMs,
      minTextChars: readiness.minTextChars,
      timeoutMs: readiness.timeoutMs,
      stableMs: readiness.stableMs,
      reason: thinReason
    } satisfies BrowserToolEvidence;
  }

  return {
    callId: call.id,
    toolName: call.name,
    ok: true,
    summary: `Extracted ${snapshot.text.length} characters from a ready page.`,
    tabId,
    url,
    title,
    text: snapshot.text,
    pageStructure,
    matchedSections: relevantSections.matchedSections,
    fallbackUsed: relevantSections.fallbackUsed ?? relevantSections.matchedSections.length === 0,
    extractionConfidence,
    metadata,
    sourceClassification,
    contentType: pageStructure.contentType,
    detectedBlockers: pageStructure.detectedBlockers,
    executeScriptOk: true,
    extractReturned: true,
    readyState: readiness.readyState,
    textChars,
    waitedMs: readiness.waitedMs,
    minTextChars: readiness.minTextChars,
    timeoutMs: readiness.timeoutMs,
    stableMs: readiness.stableMs
  } satisfies BrowserToolEvidence;
}

function shouldSkipRelevantSectionExtraction(pageStructure: PageStructure): boolean {
  if (pageStructure.contentType === "login" || pageStructure.contentType === "blank" || pageStructure.contentType === "search") {
    return true;
  }

  return pageStructure.detectedBlockers.some((blocker) =>
    blocker === "login_wall" ||
    blocker === "cookie_or_consent_wall" ||
    blocker === "access_or_bot_blocker" ||
    blocker === "removed_or_deleted"
  );
}

async function closeBrowserTab(call: Extract<BrowserToolCall, { name: "browser_close_tab" }>) {
  const tabId = await resolveTabId(call.input.tabId);
  await removeTab(tabId);

  return {
    callId: call.id,
    toolName: call.name,
    ok: true,
    summary: "Closed the requested browser tab.",
    tabId
  } satisfies BrowserToolEvidence;
}

async function resolveTabId(tabId: number | undefined): Promise<number> {
  if (tabId === undefined || tabId <= 0) {
    return getActiveTabId();
  }

  return tabId;
}

function extractPageSnapshot(maxChars: number): PageExtractionSnapshot {
  function normalizeText(text: string): string {
    return text.replace(/\s+/g, " ").trim();
  }

  function clip(text: string, maxChars: number): string {
    const normalized = normalizeText(text);
    return normalized.length <= maxChars ? normalized : `${normalized.slice(0, maxChars - 1).trim()}…`;
  }

  function selectorHintFor(element: Element): string {
    const tag = element.tagName.toLowerCase();
    const id = element.id ? `#${element.id}` : "";
    const className =
      element instanceof HTMLElement && element.className
        ? String(element.className)
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 2)
            .map((value) => `.${value}`)
            .join("")
        : "";
    return `${tag}${id}${className}`;
  }

  function visibleTextFor(element: Element | null): string {
    if (!element || !(element instanceof HTMLElement)) {
      return "";
    }
    return normalizeText(element.innerText ?? element.textContent ?? "");
  }

  function chooseReadableRootText(): string {
    return [
      ...Array.from(document.querySelectorAll<HTMLElement>("main, article, [role='main']")),
      document.body
    ]
      .map((element) => visibleTextFor(element))
      .filter((text) => text.length > 0)
      .sort((left, right) => right.length - left.length)[0] ?? "";
  }

  function inferHeading(element: Element): string | undefined {
    const heading =
      element.matches("h1,h2,h3,h4,h5,h6") ? element : element.querySelector("h1,h2,h3,h4,h5,h6");
    const text = heading?.textContent?.trim();
    return text ? clip(text, 160) : undefined;
  }

  function detectBlockers(text: string): string[] {
    const lower = text.toLowerCase();
    const blockers: string[] = [];
    if (text.length < 80) {
      blockers.push("blank_or_sparse_text");
    }
    if (/\b(sign in|log in|create account|continue with google|continue with github)\b/i.test(lower) && text.length < 3000) {
      blockers.push("login_wall");
    }
    if (/\b(cookie|cookies|privacy choices|accept all|consent preferences)\b/i.test(lower) && text.length < 3000) {
      blockers.push("cookie_or_consent_wall");
    }
    if (/\b(access denied|forbidden|captcha|verify you are human|too many requests)\b/i.test(lower)) {
      blockers.push("access_or_bot_blocker");
    }
    return Array.from(new Set(blockers));
  }

  function inferContentType(
    url: string,
    text: string,
    blockers: string[],
    sectionCount: number
  ): PageStructure["contentType"] {
    const lower = text.toLowerCase();
    let parsed: URL | undefined;
    try {
      parsed = new URL(url);
    } catch {
      parsed = undefined;
    }
    const domain = parsed?.hostname.replace(/^www\./i, "").toLowerCase() ?? "";
    const path = parsed?.pathname.toLowerCase() ?? "";
    const ogType = document.querySelector<HTMLMetaElement>('meta[property="og:type"]')?.content?.trim().toLowerCase() ?? "";

    if (blockers.includes("login_wall")) {
      return "login";
    }
    if (text.length < 80) {
      return "blank";
    }
    if (
      domain.includes("google.") ||
      path === "/search" ||
      /\b(all images|videos|shopping|people also ask|related searches)\b/i.test(lower)
    ) {
      return "search";
    }
    if (
      domain.includes("reddit.com") ||
      domain.includes("news.ycombinator.com") ||
      domain.includes("stackoverflow.com") ||
      /^forum\.|^community\.|^discuss\./.test(domain)
    ) {
      return "forum";
    }
    if (
      /^docs\.|^developer\.|^developers\./.test(domain) ||
      /\/(docs|documentation|api-reference|reference|guides?|quickstart)(\/|$)/i.test(path) ||
      /\b(documentation|api reference|sdk reference|developer docs)\b/i.test(lower.slice(0, 3000))
    ) {
      return "docs";
    }
    if (ogType === "article" || document.querySelector("article") || sectionCount >= 3) {
      return "article";
    }
    if (/\/(pricing|products?|solutions?|enterprise|platform)(\/|$)/i.test(path) || document.querySelector("nav")) {
      return "marketing";
    }
    return "unknown";
  }

  function inferConfidence(
    contentType: PageStructure["contentType"],
    textChars: number,
    blockers: string[],
    sectionCount: number
  ): PageStructure["extractionConfidence"] {
    if (blockers.some((blocker) => blocker === "login_wall" || blocker === "access_or_bot_blocker") || textChars < 120) {
      return "low";
    }
    if ((contentType === "article" || contentType === "docs" || contentType === "forum") && sectionCount > 0 && textChars >= 800) {
      return "high";
    }
    if (textChars >= 400) {
      return "medium";
    }
    return "low";
  }

  function metadataNormalizeText(text: string | undefined | null): string | undefined {
    const normalized = text?.replace(/\s+/g, " ").trim();
    return normalized || undefined;
  }

  function metaContent(...selectors: string[]): string | undefined {
    for (const selector of selectors) {
      const value = metadataNormalizeText(document.querySelector<HTMLMetaElement>(selector)?.content);
      if (value) {
        return value;
      }
    }
    return undefined;
  }

  function firstJsonLdValue(keys: string[]): string | undefined {
    const scripts = Array.from(document.querySelectorAll<HTMLScriptElement>('script[type="application/ld+json"]')).slice(0, 8);
    const values: unknown[] = [];

    function visit(value: unknown, depth: number) {
      if (depth > 4 || value === null || value === undefined) {
        return;
      }
      if (Array.isArray(value)) {
        value.slice(0, 20).forEach((item) => visit(item, depth + 1));
        return;
      }
      if (typeof value !== "object") {
        return;
      }
      const record = value as Record<string, unknown>;
      for (const key of keys) {
        const candidate = record[key];
        if (candidate !== undefined) {
          values.push(candidate);
        }
      }
      if (record["@graph"]) {
        visit(record["@graph"], depth + 1);
      }
    }

    for (const script of scripts) {
      const raw = script.textContent?.trim();
      if (!raw || raw.length > 80000) {
        continue;
      }
      try {
        visit(JSON.parse(raw), 0);
      } catch {
        // Ignore malformed JSON-LD.
      }
    }

    for (const value of values) {
      if (typeof value === "string") {
        const normalized = metadataNormalizeText(value);
        if (normalized) {
          return normalized;
        }
      }
      if (Array.isArray(value)) {
        const first = value.find((item) => typeof item === "string" || (item && typeof item === "object"));
        if (typeof first === "string") {
          return metadataNormalizeText(first);
        }
        if (first && typeof first === "object" && "name" in first) {
          return metadataNormalizeText(String((first as { name?: unknown }).name ?? ""));
        }
      }
      if (value && typeof value === "object" && "name" in value) {
        return metadataNormalizeText(String((value as { name?: unknown }).name ?? ""));
      }
    }
    return undefined;
  }

  const title = document.title || "";
  const url = location.href;
  const visibleText = chooseReadableRootText();
  const visibleTextChars = visibleText.length;
  const headings = Array.from(document.querySelectorAll("h1,h2,h3,h4"))
    .map((heading) => ({
      level: Number(heading.tagName.slice(1)),
      text: clip(heading.textContent?.trim() ?? "", 180)
    }))
    .filter((heading) => heading.text.length > 0)
    .slice(0, 30);
  const headingText = headings
    .slice(0, 8)
    .map((heading) => heading.text)
    .join("\n");
  const metaDescription =
    document.querySelector<HTMLMetaElement>('meta[name="description"]')?.content?.trim() ?? "";
  const text = [title, metaDescription, headingText, visibleText]
    .filter(Boolean)
    .join("\n\n")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxChars);

  const sectionElements: Element[] = [];
  const seenSections = new Set<Element>();
  function addSection(element: Element | null) {
    if (!element || seenSections.has(element)) {
      return;
    }
    const sectionText = visibleTextFor(element);
    if (sectionText.length < 80) {
      return;
    }
    seenSections.add(element);
    sectionElements.push(element);
  }

  Array.from(document.querySelectorAll("article, main, [role='main'], section")).forEach(addSection);
  Array.from(document.querySelectorAll("h1,h2,h3")).forEach((heading) => {
    addSection(heading.closest("section, article, main, [role='main']") ?? heading.parentElement);
  });
  if (sectionElements.length === 0 && document.body) {
    addSection(document.body);
  }

  const sectionCandidates = sectionElements
    .map((element, index) => {
      const sectionText = visibleTextFor(element);
      return {
        index,
        heading: inferHeading(element),
        selectorHint: selectorHintFor(element),
        textChars: sectionText.length,
        preview: clip(sectionText, 260)
      };
    })
    .sort((left, right) => right.textChars - left.textChars)
    .slice(0, 12)
    .map((section, index) => ({ ...section, index }));

  const links = Array.from(document.querySelectorAll("a[href]"))
    .flatMap((anchor) => {
      if (!(anchor instanceof HTMLAnchorElement)) {
        return [];
      }
      const anchorText = clip(anchor.textContent?.trim() ?? "", 120);
      if (anchorText.length < 3 || /^(skip|menu|close|privacy|terms|cookie)$/i.test(anchorText)) {
        return [];
      }
      try {
        const resolved = new URL(anchor.href, location.href);
        if (!/^https?:$/i.test(resolved.protocol)) {
          return [];
        }
        return [{ text: anchorText, url: resolved.href }];
      } catch {
        return [];
      }
    })
    .filter((link, index, all) => all.findIndex((candidate) => candidate.url === link.url) === index)
    .slice(0, 25);

  const detectedBlockers = detectBlockers(visibleText);
  const contentType = inferContentType(url, visibleText, detectedBlockers, sectionCandidates.length);
  const extractionConfidence = inferConfidence(contentType, visibleTextChars, detectedBlockers, sectionCandidates.length);
  const canonicalHref = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href;
  const canonicalUrl = canonicalHref ? new URL(canonicalHref, location.href).href : undefined;
  const metadata: PageMetadata = {
    canonicalUrl,
    title: metaContent('meta[property="og:title"]', 'meta[name="twitter:title"]') ?? metadataNormalizeText(document.title),
    description: metaContent('meta[name="description"]', 'meta[property="og:description"]', 'meta[name="twitter:description"]'),
    publishedDate:
      metaContent(
        'meta[property="article:published_time"]',
        'meta[name="article:published_time"]',
        'meta[name="pubdate"]',
        'meta[itemprop="datePublished"]'
      ) ?? firstJsonLdValue(["datePublished", "dateCreated"]),
    modifiedDate:
      metaContent(
        'meta[property="article:modified_time"]',
        'meta[name="article:modified_time"]',
        'meta[itemprop="dateModified"]',
        'meta[name="last-modified"]'
      ) ?? firstJsonLdValue(["dateModified", "dateUpdated"]),
    author: metaContent('meta[name="author"]', 'meta[property="article:author"]') ?? firstJsonLdValue(["author", "creator"]),
    siteName: metaContent('meta[property="og:site_name"]', 'meta[name="application-name"]') ?? firstJsonLdValue(["publisher"]),
    ogType: metaContent('meta[property="og:type"]')
  };

  return {
    title,
    url,
    text,
    textChars: text.length,
    pageStructure: {
      title,
      url,
      finalUrl: url,
      readyState: document.readyState,
      textChars: visibleTextChars,
      headings,
      sectionCandidates,
      links,
      detectedBlockers,
      contentType,
      extractionConfidence
    },
    metadata
  };
}

function extractRelevantSectionsFromPage(
  targetTerms: string[],
  headings: string[],
  maxChars: number
): RelevantSectionsResult {
  function normalizeText(text: string): string {
    return text.replace(/\s+/g, " ").trim();
  }

  function clip(text: string, max: number): string {
    const normalized = normalizeText(text);
    return normalized.length <= max ? normalized : `${normalized.slice(0, max - 1).trim()}…`;
  }

  function unique(values: string[]): string[] {
    return Array.from(new Set(values));
  }

  function normalizeTerm(term: string): string {
    return term.toLowerCase().replace(/\s+/g, " ").trim();
  }

  function isGenericPageTransformTerm(term: string): boolean {
    return (
      /^(this|current|page|pages?|site|tab|text|paragraph|message|email|copy|draft|turn|into|make|create|rewrite|edit|proofread|improve|clearer|checklist|summarize|summarise|explain|sound|about)$/i.test(term) ||
      /^(turn|make|create|rewrite|edit|proofread|improve|summarize|summarise|explain)\s+(this\s+)?(page|text|paragraph|message|email|copy|draft)(\s+into\s+a?\s+checklist|\s+to\s+sound\s+clearer)?$/i.test(term) ||
      /^what\s+is\s+this\s+(page|site|tab|article|post|document|doc)\s+about\??$/i.test(term)
    );
  }

  function pickDistributedSections<T>(sections: T[], maxCount: number): T[] {
    if (sections.length <= maxCount) {
      return sections;
    }

    const indexes = new Set<number>();
    for (let slot = 0; slot < maxCount; slot += 1) {
      indexes.add(Math.round((slot * (sections.length - 1)) / Math.max(1, maxCount - 1)));
    }
    return Array.from(indexes)
      .sort((left, right) => left - right)
      .map((index) => sections[index])
      .filter((section): section is T => section !== undefined);
  }

  function pickDistributedTextChunks(text: string, maxCount: number, maxChars: number) {
    const normalized = normalizeText(text);
    if (normalized.length < 80) {
      return [];
    }

    const chunkCount = Math.min(maxCount, Math.max(1, Math.ceil(normalized.length / 900)));
    const chunkSize = Math.max(320, Math.min(900, Math.floor(maxChars / Math.max(1, chunkCount))));
    const maxStart = Math.max(0, normalized.length - chunkSize);
    const chunks: Array<{
      index: number;
      heading: string;
      matchedTerms: string[];
      score: number;
      text: string;
    }> = [];

    for (let index = 0; index < chunkCount; index += 1) {
      const approximateStart = chunkCount === 1 ? 0 : Math.round((index * maxStart) / Math.max(1, chunkCount - 1));
      const leftBoundary = approximateStart === 0 ? 0 : normalized.lastIndexOf(" ", approximateStart);
      const start = leftBoundary > approximateStart - 80 ? leftBoundary + 1 : approximateStart;
      const rawChunk = normalized.slice(start, start + chunkSize);
      const rightBoundary = rawChunk.length === chunkSize ? rawChunk.lastIndexOf(" ") : rawChunk.length;
      const chunk = rawChunk.slice(0, rightBoundary > 240 ? rightBoundary : rawChunk.length).trim();
      if (chunk.length >= 80) {
        chunks.push({
          index,
          heading: `Page excerpt ${index + 1} of ${chunkCount}`,
          matchedTerms: [],
          score: 0,
          text: chunk
        });
      }
    }

    return chunks;
  }

  function visibleTextFor(element: Element | null): string {
    if (!element || !(element instanceof HTMLElement)) {
      return "";
    }
    return normalizeText(element.innerText ?? element.textContent ?? "");
  }

  function chooseReadableRootText(): string {
    return [
      ...Array.from(document.querySelectorAll<HTMLElement>("main, article, [role='main']")),
      document.body
    ]
      .map((element) => visibleTextFor(element))
      .filter((text) => text.length > 0)
      .sort((left, right) => right.length - left.length)[0] ?? "";
  }

  function inferHeading(element: Element): string | undefined {
    const heading =
      element.matches("h1,h2,h3,h4,h5,h6") ? element : element.querySelector("h1,h2,h3,h4,h5,h6");
    const text = heading?.textContent?.trim();
    return text ? clip(text, 160) : undefined;
  }

  const baseTerms = unique(
    [...targetTerms, ...headings]
      .map(normalizeTerm)
      .filter((term) => term.length >= 3 && term.length <= 80)
      .slice(0, 48)
  );
  const hasSpecificTargetTerms = targetTerms
    .map(normalizeTerm)
    .some((term) => term.length >= 3 && term.length <= 80 && !isGenericPageTransformTerm(term));
  const wantsCounterEvidence = baseTerms.some((term) =>
    /\b(vs|versus|compare|comparison|alternative|complaint|issue|problem|limit|limitation|caveat|drawback|tradeoff)\b/i.test(term)
  );
  const counterEvidenceTerms = wantsCounterEvidence
    ? ["limitation", "limits", "caveat", "drawback", "tradeoff", "complaint", "issue", "problem", "alternative", "versus", "compared"]
    : [];
  const terms = unique([...baseTerms, ...counterEvidenceTerms]);

  const sectionElements: Element[] = [];
  const seen = new Set<Element>();
  function addSection(element: Element | null) {
    if (!element || seen.has(element)) {
      return;
    }
    const text = visibleTextFor(element);
    if (text.length < 80) {
      return;
    }
    seen.add(element);
    sectionElements.push(element);
  }

  Array.from(document.querySelectorAll("article, main, [role='main'], section")).forEach(addSection);
  Array.from(document.querySelectorAll("h1,h2,h3")).forEach((heading) => {
    addSection(heading.closest("section, article, main, [role='main']") ?? heading.parentElement);
  });
  if (sectionElements.length === 0 && document.body) {
    addSection(document.body);
  }

  const scored = sectionElements
    .map((element, index) => {
      const text = visibleTextFor(element);
      const heading = inferHeading(element);
      const lower = `${heading ?? ""} ${text}`.toLowerCase();
      const matchedTerms = terms.filter((term) => lower.includes(term));
      const score = matchedTerms.reduce((total, term) => total + (heading?.toLowerCase().includes(term) ? 4 : 2), 0);
      return {
        index,
        heading,
        matchedTerms,
        score,
        text
      };
    })
    .filter((section) => section.text.length >= 80)
    .sort((left, right) => {
      const scoreDiff = right.score - left.score;
      return scoreDiff !== 0 ? scoreDiff : left.index - right.index;
    });

  const scoredByDocumentOrder = [...scored].sort((left, right) => left.index - right.index);
  const isGenericOverview = !hasSpecificTargetTerms;
  const selected = hasSpecificTargetTerms
    ? scored.filter((section) => section.score > 0).slice(0, 6)
    : pickDistributedSections(scoredByDocumentOrder, 6);
  const fallbackUsed = selected.length === 0 || !hasSpecificTargetTerms;
  const fallback = selected.length === 0 ? pickDistributedSections(scoredByDocumentOrder, 4) : [];
  const wholePageChunks =
    isGenericOverview && selected.length <= 2
      ? pickDistributedTextChunks(chooseReadableRootText(), 6, maxChars)
      : [];
  const sourceSections = wholePageChunks.length > 0 ? wholePageChunks : selected.length > 0 ? selected : fallback;
  const matchedSections: RelevantSection[] = [];
  let usedChars = 0;
  const sectionCharBudget =
    isGenericOverview && sourceSections.length > 1
      ? Math.max(320, Math.min(900, Math.floor(maxChars / sourceSections.length)))
      : 1600;

  for (const section of sourceSections) {
    if (usedChars >= maxChars) {
      break;
    }
    const remaining = Math.max(0, maxChars - usedChars);
    if (remaining < 120) {
      break;
    }
    const text = clip(section.text, Math.min(sectionCharBudget, remaining));
    usedChars += text.length;
    matchedSections.push({
      heading: section.heading,
      matchedTerms: section.matchedTerms,
      text,
      textChars: text.length
    });
  }

  const extractionConfidence: RelevantSectionsResult["extractionConfidence"] =
    matchedSections.some((section) => section.matchedTerms.length >= 2)
      ? "high"
      : matchedSections.length > 0
        ? "medium"
        : "low";

  return {
    title: document.title || undefined,
    url: location.href,
    matchedSections,
    fallbackUsed,
    extractionConfidence
  };
}

function inspectPageTargetCandidates(): PageTargetCandidate[] {
  type ScoredCandidate = PageTargetCandidate & { score: number };

  const pricePattern = /(?:[$€£]\s?\d[\d,.]*(?:\.\d{2})?(?:\s?(?:\/mo|\/month|per\s+month))?|\b\d[\d,.]*(?:\.\d{2})?\s?(?:usd|eur|gbp|dollars?|\/mo|\/month|per\s+month)\b)/gi;
  const skipTextPattern = /\b(filter|sort|subtotal|total|cart|privacy|terms|cookie|sponsored links?)\b/i;
  const filterRegionPattern = /\b(refine results|filter by|sort by|price range|product rating|installed memory|features|departments?|customer ratings?|brands?)\b/i;
  const adRegionPattern = /\badvertisement\b|(^|\s)ad($|\s|[.:])/i;
  const sponsoredPattern = /\bsponsored\b/i;

  function normalizeText(text: string): string {
    return text.replace(/\s+/g, " ").trim();
  }

  function clip(text: string, maxChars: number): string {
    const normalized = normalizeText(text);
    return normalized.length <= maxChars ? normalized : `${normalized.slice(0, maxChars - 1).trim()}...`;
  }

  function hashText(text: string): string {
    let hash = 0;
    for (let index = 0; index < text.length; index += 1) {
      hash = (hash * 31 + text.charCodeAt(index)) >>> 0;
    }
    return hash.toString(36);
  }

  function normalizeKeyText(text: string | undefined): string {
    return normalizeText(text ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9$€£.]+/g, " ")
      .trim();
  }

  function normalizePriceKey(price: string): string {
    return price.toLowerCase().replace(/\s+/g, "");
  }

  function isVisibleElement(element: Element): boolean {
    if (!(element instanceof HTMLElement)) {
      return false;
    }
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
      return false;
    }
    const rect = element.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) {
      return false;
    }
    return rect.bottom >= 0 && rect.right >= 0 && rect.top <= window.innerHeight && rect.left <= window.innerWidth;
  }

  function isVisibleAtCenter(element: Element): boolean {
    if (typeof document.elementFromPoint !== "function") {
      return true;
    }

    const rect = element.getBoundingClientRect();
    const x = Math.min(Math.max(rect.left + rect.width / 2, 0), Math.max(window.innerWidth - 1, 0));
    const y = Math.min(Math.max(rect.top + rect.height / 2, 0), Math.max(window.innerHeight - 1, 0));
    const topElement = document.elementFromPoint(x, y);
    if (!topElement) {
      return true;
    }
    return element === topElement || element.contains(topElement) || topElement.contains(element);
  }

  function visibleTextFor(element: Element | null): string {
    if (!element || !(element instanceof HTMLElement) || !isVisibleElement(element)) {
      return "";
    }
    return normalizeText(element.innerText ?? element.textContent ?? "");
  }

  function visibleLinesFor(element: Element | null): string[] {
    if (!element || !(element instanceof HTMLElement) || !isVisibleElement(element)) {
      return [];
    }
    return (element.innerText ?? element.textContent ?? "")
      .split(/\n+/)
      .map((line) => normalizeText(line))
      .filter((line) => line.length > 0);
  }

  function elementBox(element: Element) {
    const rect = element.getBoundingClientRect();
    return {
      x: Math.max(0, Math.round(rect.left)),
      y: Math.max(0, Math.round(rect.top)),
      width: Math.max(1, Math.round(rect.width)),
      height: Math.max(1, Math.round(rect.height))
    };
  }

  function priceCount(text: string): number {
    return Array.from(text.matchAll(new RegExp(pricePattern.source, "gi"))).length;
  }

  function isRowLikeElement(element: Element): boolean {
    return element.tagName.toLowerCase() === "tr" || element.getAttribute("role")?.toLowerCase() === "row";
  }

  function isTargetSizedBox(element: Element): boolean {
    const box = element.getBoundingClientRect();
    const viewportArea = Math.max(1, window.innerWidth * window.innerHeight);
    const area = box.width * box.height;
    if (isRowLikeElement(element)) {
      return (
        box.width <= Math.min(window.innerWidth * 0.98, 1400) &&
        box.height <= Math.min(240, window.innerHeight * 0.38) &&
        area / viewportArea <= 0.3
      );
    }
    return (
      box.width <= Math.min(680, window.innerWidth * 0.72) &&
      box.height <= Math.min(720, window.innerHeight * 0.88) &&
      area / viewportArea <= 0.38
    );
  }

  function isRejectedRegion(element: Element): boolean {
    let current: Element | null = element;
    const viewportArea = Math.max(1, window.innerWidth * window.innerHeight);
    while (current && current !== document.body && current !== document.documentElement) {
      const tagName = current.tagName.toLowerCase();
      if (["nav", "header", "footer", "form"].includes(tagName)) {
        return true;
      }

      const role = current.getAttribute("role")?.toLowerCase() ?? "";
      const ariaLabel = current.getAttribute("aria-label")?.toLowerCase() ?? "";
      if (
        role === "navigation" ||
        role === "search" ||
        /\b(filter|refine|sort|navigation|search)\b/i.test(ariaLabel)
      ) {
        return true;
      }

      const text = clip(visibleTextFor(current), 700);
      const box = current.getBoundingClientRect();
      const isLocalOrNarrow = current === element || box.width <= 420 || (box.width * box.height) / viewportArea <= 0.18;
      const controls = current.querySelectorAll("input, select, textarea").length;
      if (isLocalOrNarrow && controls > 0 && filterRegionPattern.test(text)) {
        return true;
      }
      if (isLocalOrNarrow && filterRegionPattern.test(text)) {
        return true;
      }
      if (isLocalOrNarrow && (adRegionPattern.test(text) || adRegionPattern.test(ariaLabel))) {
        return true;
      }

      current = current.parentElement;
    }
    return false;
  }

  function isFilterPriceText(text: string): boolean {
    return (
      /\b(under|over)\s*[$€£]\s?\d/i.test(text) ||
      /[$€£]\s?\d[\d,.]*\s*[-–—]\s*[$€£]\s?\d/i.test(text) ||
      (text.length < 220 && filterRegionPattern.test(text))
    );
  }

  function extractPrices(text: string): string[] {
    return Array.from(text.matchAll(new RegExp(pricePattern.source, "gi")))
      .map((match) => normalizeText(match[0] ?? ""))
      .filter((price) => price.length > 0 && price.length <= 28);
  }

  function isSecondaryPriceText(text: string, price: string, allPrices: string[]): boolean {
    const normalizedPrice = normalizePriceKey(price);
    const hasOtherLikelyFullPrice = allPrices.some((candidate) => {
      if (normalizePriceKey(candidate) === normalizedPrice) {
        return false;
      }
      return !/\b(\/mo|\/month|per\s+month|monthly)\b/i.test(candidate);
    });
    const contexts = Array.from(text.matchAll(new RegExp(pricePattern.source, "gi")))
      .filter((match) => normalizePriceKey(match[0] ?? "") === normalizedPrice)
      .map((match) => {
        const index = match.index ?? 0;
        const before = text.slice(Math.max(0, index - 36), index);
        const after = text.slice(index + (match[0]?.length ?? price.length), Math.min(text.length, index + price.length + 36));
        return {
          before,
          after,
          full: `${before}${match[0] ?? price}${after}`
        };
      });

    if (contexts.length === 0) {
      return false;
    }

    return contexts.every((context) => {
      const beforeHasOtherPrice = priceCount(context.before) > 0;
      if (
        (/\b(save|savings?|discount|coupon)\b/i.test(context.before) && !beforeHasOtherPrice) ||
        /\b\d+%\s*off\b/i.test(context.full) ||
        /^\s*off\b/i.test(context.after) ||
        /\boff\s*$/i.test(context.before)
      ) {
        return true;
      }
      if (/\b(was|list price|original|regular|reg\.?)\b/i.test(context.before) && !beforeHasOtherPrice) {
        return true;
      }
      if (/\b(shipping|delivery|tax|fees?)\b/i.test(context.full)) {
        return true;
      }
      return hasOtherLikelyFullPrice && /\b(\/mo|\/month|per\s+month|monthly|installment|payments?|financing)\b/i.test(context.full);
    });
  }

  function choosePrimaryPrice(prices: string[], text: string): string | undefined {
    return prices.find((price) => !isSecondaryPriceText(text, price, prices)) ?? prices[0];
  }

  function isUsefulTitle(text: string, price: string): boolean {
    const normalized = normalizeText(text);
    if (normalized.length < 3 || normalized.length > 140) {
      return false;
    }
    if (normalized === price || (new RegExp(pricePattern.source, "gi").test(normalized) && normalized.replace(new RegExp(pricePattern.source, "gi"), "").trim().length < 3)) {
      return false;
    }
    if (filterRegionPattern.test(normalized) || adRegionPattern.test(normalized) || sponsoredPattern.test(normalized)) {
      return false;
    }
    if (/\b\d{1,3}%\s*off\b/i.test(normalized)) {
      return false;
    }
    if (/^(best buy|walmart|amazon|target|ebay|shop|shop now|more|details|view details|learn more|add to cart|buy now|track price|nearby|free delivery|sponsored)$/i.test(normalized)) {
      return false;
    }
    return true;
  }

  function hasCommerceOptionSignals(container: Element, title: string | undefined, text: string): boolean {
    if (isRejectedRegion(container)) {
      return false;
    }

    const controls = container.querySelectorAll("input, select, textarea").length;
    if (controls > 0 && !/\b(add to cart|buy now|choose plan|select plan|subscribe)\b/i.test(text)) {
      return false;
    }

    if (priceCount(text) > 5) {
      return false;
    }

    const hasImage = Boolean(container.querySelector("img, picture"));
    const hasLink = Array.from(container.querySelectorAll("a[href]")).some((link) => {
      const linkText = visibleTextFor(link);
      return linkText.length >= 4 && !filterRegionPattern.test(linkText) && !adRegionPattern.test(linkText);
    });
    const hasHeading = Boolean(container.querySelector("h1,h2,h3,h4,[role='heading']"));
    const hasRatingOrReviews = /\b(\d(?:\.\d)?\s*[★☆]|stars?|ratings?|reviews?)\b/i.test(text);
    const hasSellerOrFulfillment = /\b(seller|store|delivery|shipping|in stock|pickup|best buy|walmart|amazon|target|ebay)\b/i.test(text);
    const hasPlanSignals = /\b(plan|per user|seat|team|enterprise|starter|pro|business|annual|monthly|choose plan|select plan)\b/i.test(text);
    const isTableRow = Boolean(container.closest("tr,[role='row']") && container.querySelectorAll("td,th,[role='cell'],[role='rowheader']").length >= 2);

    if (title && (hasImage || hasLink || hasHeading || hasRatingOrReviews || hasSellerOrFulfillment || hasPlanSignals)) {
      return true;
    }
    if (isTableRow && (title || hasLink || hasPlanSignals)) {
      return true;
    }
    return hasPlanSignals && (hasHeading || hasLink);
  }

  function findCardContainer(element: Element): HTMLElement {
    const selectors = [
      "[data-testid*='product' i]",
      "[data-testid*='card' i]",
      "[class*='product' i]",
      "[class*='card' i]",
      "[class*='plan' i]",
      "[class*='pricing' i]",
      "[class*='listing' i]",
      "[role='listitem']",
      "article",
      "li",
      "tr"
    ];
    for (const selector of selectors) {
      const match = element.closest(selector);
      if (match instanceof HTMLElement && isVisibleElement(match)) {
        const text = visibleTextFor(match);
        if (text.length >= 20 && text.length <= 1600 && isTargetSizedBox(match) && !isRejectedRegion(match)) {
          return match;
        }
      }
    }

    let current = element.parentElement;
    let best: HTMLElement | undefined;
    let bestScore = -1;
    while (current && current !== document.body) {
      if (!isVisibleElement(current)) {
        current = current.parentElement;
        continue;
      }
      const text = visibleTextFor(current);
      if (text.length >= 30 && text.length <= 1200 && isTargetSizedBox(current) && !isRejectedRegion(current)) {
        const score =
          Math.min(text.length, 260) -
          Math.max(0, priceCount(text) - 2) * 45 -
          Math.round((current.getBoundingClientRect().width * current.getBoundingClientRect().height) / 6000) +
          (current.querySelector("a[href], h1, h2, h3, h4, [role='heading']") ? 180 : 0) +
          (current.querySelector("img, picture") ? 90 : 0) +
          (current.querySelector("[aria-label*='rating' i], [class*='rating' i], [class*='review' i]") ? 60 : 0);
        if (score > bestScore) {
          best = current;
          bestScore = score;
        }
      }
      current = current.parentElement;
    }

    return best ?? (element instanceof HTMLElement ? element : document.body);
  }

  function inferTitle(container: Element, price: string): string | undefined {
    const row = container.closest("tr,[role='row']");
    if (row) {
      const rowLabel = Array.from(row.querySelectorAll("th,td,[role='cell'],[role='rowheader']"))
        .map((item) => visibleTextFor(item))
        .filter((text) => isUsefulTitle(text, price))
        .find((text) => !new RegExp(pricePattern.source, "gi").test(text));
      if (rowLabel) {
        return clip(rowLabel, 100);
      }
    }

    const heading = Array.from(container.querySelectorAll("h1,h2,h3,h4,[role='heading']"))
      .map((item) => visibleTextFor(item))
      .find((text) => isUsefulTitle(text, price));
    if (heading) {
      return clip(heading, 100);
    }

    const linkText = Array.from(container.querySelectorAll("a[href]"))
      .map((item) => visibleTextFor(item))
      .filter((text) => isUsefulTitle(text, price))
      .sort((left, right) => right.length - left.length)[0];
    if (linkText) {
      return clip(linkText, 100);
    }

    const lines = visibleLinesFor(container);
    const priceLineIndex = lines.findIndex((line) => line.includes(price) || new RegExp(pricePattern.source, "i").test(line));
    if (priceLineIndex > 0) {
      const candidates: string[] = [];
      const start = Math.max(0, priceLineIndex - 4);
      for (let lineStart = start; lineStart < priceLineIndex; lineStart += 1) {
        const parts: string[] = [];
        for (let lineIndex = lineStart; lineIndex < priceLineIndex; lineIndex += 1) {
          const line = lines[lineIndex];
          if (!line || !isUsefulTitle(line, price)) {
            continue;
          }
          parts.push(line);
        }
        if (parts.length > 0) {
          candidates.push(parts.join(" "));
        }
      }

      const lineTitle = candidates
        .map((item) => clip(item, 100))
        .filter((item) => isUsefulTitle(item, price))
        .sort((left, right) => right.length - left.length)[0];
      if (lineTitle) {
        return lineTitle;
      }
    }

    const text = visibleTextFor(container).replace(price, " ");
    const sentence = text
      .split(/(?<=[.!?])\s+|\s{2,}/)
      .map((part) => part.trim())
      .find((part) => isUsefulTitle(part, price) && !skipTextPattern.test(part) && !sponsoredPattern.test(part));
    return sentence ? clip(sentence, 100) : undefined;
  }

  function inferUrl(container: Element): string | undefined {
    const anchor = container.matches("a[href]") ? container : container.querySelector("a[href]");
    if (!(anchor instanceof HTMLAnchorElement)) {
      return undefined;
    }
    try {
      const url = new URL(anchor.href, location.href);
      return /^https?:$/i.test(url.protocol) ? url.href : undefined;
    } catch {
      return undefined;
    }
  }

  function inferKind(container: Element, text: string): PageTargetCandidate["kind"] {
    if (container.closest("tr")) {
      return "table_row";
    }
    if (/\b(plan|per user|seat|team|enterprise|starter|pro|business|annual|monthly)\b/i.test(text)) {
      return "pricing_plan";
    }
    if (/\b(add to cart|buy now|model|brand|shipping|reviews?|rating|stars?)\b/i.test(text)) {
      return "product";
    }
    if ((extractPrices(text).length > 0 && container.closest("[role='listitem'], article, li")) || /\b(result|listing|sponsored|seller)\b/i.test(text)) {
      return "listing";
    }
    return "price";
  }

  function confidenceFor(kind: PageTargetCandidate["kind"], title: string | undefined, text: string, container: Element): PageTargetCandidate["confidence"] {
    const hasStrongContext =
      isTargetSizedBox(container) &&
      !isRejectedRegion(container) &&
      (container.querySelector("a[href], h1, h2, h3, h4, [role='heading']") || kind === "table_row");
    if ((kind === "product" || kind === "pricing_plan" || kind === "listing" || kind === "table_row") && title && text.length >= 20 && hasStrongContext) {
      return sponsoredPattern.test(text) ? "medium" : "high";
    }
    if ((kind === "product" || kind === "pricing_plan" || kind === "listing" || kind === "table_row") && title && text.length >= 20) {
      return "high";
    }
    if (title || container.querySelector("a[href], h1, h2, h3, h4")) {
      return "medium";
    }
    return "low";
  }

  function labelFor(price: string, title: string | undefined, nearbyText: string): string {
    return clip([price, title ?? nearbyText].filter(Boolean).join(" - "), 130);
  }

  function addCandidateFromContainer(container: Element, priceSource: Element, price: string, baseScore: number) {
    const containerText = visibleTextFor(container);
    const containerPrices = extractPrices(containerText);
    if (isSecondaryPriceText(containerText, price, containerPrices)) {
      return;
    }
    if (!isVisibleAtCenter(container)) {
      return;
    }

    const nearbyText = clip(containerText, 360);
    if (
      nearbyText.length < 8 ||
      isFilterPriceText(nearbyText) ||
      adRegionPattern.test(nearbyText) ||
      (skipTextPattern.test(nearbyText) && nearbyText.length < 80)
    ) {
      return;
    }

    const title = inferTitle(container, price);
    if (!hasCommerceOptionSignals(container, title, nearbyText)) {
      return;
    }

    const kind = inferKind(container, nearbyText);
    const confidence = confidenceFor(kind, title, nearbyText, container);
    const box = elementBox(container);
    if (!isRowLikeElement(container) && (box.width > Math.min(720, window.innerWidth * 0.75) || box.height > Math.min(740, window.innerHeight * 0.9))) {
      return;
    }

    const score =
      baseScore +
      (confidence === "high" ? 30 : confidence === "medium" ? 20 : 10) +
      (title ? 8 : 0) +
      (kind !== "price" ? 6 : 0);

    candidates.push({
      id: `target-${candidates.length + 1}`,
      kind,
      label: labelFor(price, title, nearbyText),
      text: clip(visibleTextFor(priceSource), 220),
      price,
      title,
      url: inferUrl(container),
      nearbyText,
      confidence,
      boundingBox: box,
      score
    });
  }

  function addCardRootCandidates() {
    const roots = Array.from(
      document.body?.querySelectorAll(
        [
          "[data-testid*='product' i]",
          "[data-testid*='card' i]",
          "[class*='product' i]",
          "[class*='card' i]",
          "[class*='listing' i]",
          "[role='listitem']",
          "article",
          "li",
          "tr",
          "a[href]"
        ].join(",")
      ) ?? []
    );

    for (const root of roots) {
      if (!isVisibleElement(root) || isRejectedRegion(root) || !isTargetSizedBox(root)) {
        continue;
      }

      const text = visibleTextFor(root);
      if (text.length < 25 || text.length > 900 || isFilterPriceText(text) || adRegionPattern.test(text)) {
        continue;
      }

      const prices = extractPrices(text).filter((price) => !isFilterPriceText(price));
      if (prices.length === 0 || prices.length > 5) {
        continue;
      }

      const firstPrice = choosePrimaryPrice(prices, text);
      if (!firstPrice) {
        continue;
      }

      const title = inferTitle(root, firstPrice);
      if (!hasCommerceOptionSignals(root, title, clip(text, 360))) {
        continue;
      }

      addCandidateFromContainer(root, root, firstPrice, 16);
    }
  }

  const candidates: ScoredCandidate[] = [];
  const textElements = Array.from(document.body?.querySelectorAll("body *") ?? []).filter(isVisibleElement);

  for (const element of textElements) {
    if (/^(html|body|main|section|nav|aside|header|footer)$/i.test(element.tagName)) {
      continue;
    }
    if (isRejectedRegion(element)) {
      continue;
    }
    const ownText = normalizeText(Array.from(element.childNodes)
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent ?? "")
      .join(" "));
    const elementText = visibleTextFor(element);
    const searchableText = ownText || (element.children.length <= 3 && elementText.length <= 220 ? elementText : "");
    if (!searchableText || searchableText.length > 240) {
      continue;
    }
    if (isFilterPriceText(searchableText)) {
      continue;
    }
    const matches = Array.from(searchableText.matchAll(pricePattern)).slice(0, 3);
    if (matches.length === 0) {
      continue;
    }

    for (const match of matches) {
      const price = normalizeText(match[0] ?? "");
      if (!price || price.length > 28) {
        continue;
      }
      const container = findCardContainer(element);
      const containerText = visibleTextFor(container);
      if (isSecondaryPriceText(containerText, price, extractPrices(containerText))) {
        continue;
      }
      addCandidateFromContainer(container, element, price, 0);
    }
  }

  addCardRootCandidates();

  const deduped = new Map<string, ScoredCandidate>();
  candidates
    .filter((candidate) => candidate.boundingBox.width >= 8 && candidate.boundingBox.height >= 8)
    .sort((left, right) => right.score - left.score || left.boundingBox.y - right.boundingBox.y)
    .forEach((candidate) => {
      const key = buildCandidateDedupeKey(candidate);
      const current = deduped.get(key);
      if (!current || candidate.score > current.score) {
        deduped.set(key, candidate);
      }
    });

  return Array.from(deduped.values())
    .sort((left, right) => right.score - left.score || left.boundingBox.y - right.boundingBox.y)
    .slice(0, 12)
    .map(({ score: _score, ...candidate }, index) => ({
      ...candidate,
      id: `target-${hashText(buildCandidateDedupeKey(candidate)) || index + 1}`
    }));

  function buildCandidateDedupeKey(candidate: PageTargetCandidate): string {
    const title = normalizeKeyText(candidate.title ?? candidate.label);
    const price = normalizePriceKey(candidate.price ?? "");
    const url = candidate.url ? normalizeKeyText(candidate.url) : "";
    if (title && price) {
      return ["strong", price, title, url].filter(Boolean).join("|");
    }
    return [
      "weak",
      price,
      hashText(normalizeKeyText(candidate.nearbyText).slice(0, 220)),
      Math.round(candidate.boundingBox.x / 16),
      Math.round(candidate.boundingBox.y / 16),
      Math.round(candidate.boundingBox.width / 16),
      Math.round(candidate.boundingBox.height / 16),
      url
    ].join("|");
  }
}

function showTargetConfirmationOverlay(
  request: TargetConfirmationRequest,
  timeoutMs: number
): Promise<TargetOverlayResult> {
  const overlayId = "knowledge-sidebar-target-overlay";
  const highlightId = "knowledge-sidebar-target-hover-highlight";
  const overlayStateKey = "__knowledgeSidebarTargetOverlay";
  type OverlayState = {
    finish: (result: TargetOverlayResult) => void;
  };
  type OverlayWindow = Window & typeof globalThis & {
    __knowledgeSidebarTargetOverlay?: OverlayState;
  };
  void request;
  const overlayWindow = window as OverlayWindow;
  function removeOverlayDom() {
    document.getElementById(overlayId)?.remove();
    document.getElementById(highlightId)?.remove();
  }

  const manualPricePattern = /(?:[$€£]\s?\d[\d,.]*(?:\.\d{2})?(?:\s?(?:\/mo|\/month|per\s+month))?|\b\d[\d,.]*(?:\.\d{2})?\s?(?:usd|eur|gbp|dollars?|\/mo|\/month|per\s+month)\b)/gi;

  function normalizeManualText(text: string): string {
    return text.replace(/\s+/g, " ").trim();
  }

  function clipManualText(text: string, maxChars: number): string {
    const normalized = normalizeManualText(text);
    return normalized.length <= maxChars ? normalized : `${normalized.slice(0, maxChars - 1).trim()}...`;
  }

  function hashManualText(text: string): string {
    let hash = 0;
    for (let index = 0; index < text.length; index += 1) {
      hash = (hash * 31 + text.charCodeAt(index)) >>> 0;
    }
    return hash.toString(36);
  }

  function isVisibleManualElement(element: Element): boolean {
    if (!(element instanceof HTMLElement)) {
      return false;
    }
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
      return false;
    }
    const rect = element.getBoundingClientRect();
    return rect.width >= 8 && rect.height >= 8;
  }

  function visibleManualTextFor(element: Element | null): string {
    if (!element || !(element instanceof HTMLElement) || !isVisibleManualElement(element)) {
      return "";
    }
    return normalizeManualText(element.innerText ?? element.textContent ?? "");
  }

  function elementManualBox(element: Element) {
    const rect = element.getBoundingClientRect();
    return {
      x: Math.max(0, Math.round(rect.left)),
      y: Math.max(0, Math.round(rect.top)),
      width: Math.max(1, Math.round(rect.width)),
      height: Math.max(1, Math.round(rect.height))
    };
  }

  function extractManualPrices(text: string): string[] {
    return Array.from(text.matchAll(new RegExp(manualPricePattern.source, "gi")))
      .map((match) => normalizeManualText(match[0] ?? ""))
      .filter((price) => price.length > 0 && price.length <= 28);
  }

  function normalizeManualPriceKey(price: string): string {
    return price.toLowerCase().replace(/\s+/g, "");
  }

  function chooseManualPrimaryPrice(prices: string[], text = ""): string | undefined {
    return prices.find((price) => !isSecondaryManualPrice(text, price, prices)) ?? prices[0];
  }

  function isSecondaryManualPrice(text: string, price: string, prices: string[]): boolean {
    const normalizedPrice = normalizeManualPriceKey(price);
    const hasOtherLikelyFullPrice = prices.some((candidate) => normalizeManualPriceKey(candidate) !== normalizedPrice && !/\b(\/mo|\/month|per\s+month|monthly)\b/i.test(candidate));
    const contexts = Array.from(text.matchAll(new RegExp(manualPricePattern.source, "gi")))
      .filter((match) => normalizeManualPriceKey(match[0] ?? "") === normalizedPrice)
      .map((match) => {
        const index = match.index ?? 0;
        const before = text.slice(Math.max(0, index - 36), index);
        const after = text.slice(index + (match[0]?.length ?? price.length), Math.min(text.length, index + price.length + 36));
        return {
          before,
          after,
          full: `${before}${match[0] ?? price}${after}`
        };
      });

    return contexts.length > 0 && contexts.every((context) => {
      const beforeHasOtherPrice = Array.from(context.before.matchAll(new RegExp(manualPricePattern.source, "gi"))).length > 0;
      if (
        (/\b(save|savings?|discount|coupon|was|list price|original|regular|reg\.?)\b/i.test(context.before) && !beforeHasOtherPrice) ||
        /\b(shipping|delivery|tax|fees?)\b/i.test(context.full) ||
        /^\s*off\b/i.test(context.after) ||
        /\boff\s*$/i.test(context.before)
      ) {
        return true;
      }
      return hasOtherLikelyFullPrice && /\b(\/mo|\/month|per\s+month|monthly|installment|payments?|financing)\b/i.test(context.full);
    });
  }

  function inferManualTitle(container: Element, price: string): string | undefined {
    const headingOrLink = Array.from(container.querySelectorAll("h1,h2,h3,h4,[role='heading'],a[href]"))
      .map((item) => visibleManualTextFor(item))
      .find((text) => text.length >= 3 && text !== price && !new RegExp(manualPricePattern.source, "gi").test(text));
    if (headingOrLink) {
      return clipManualText(headingOrLink, 100);
    }
    const text = visibleManualTextFor(container).replace(price, " ");
    return clipManualText(text, 100) || undefined;
  }

  function inferManualUrl(container: Element): string | undefined {
    const anchor = container.matches("a[href]") ? container : container.querySelector("a[href]");
    if (!(anchor instanceof HTMLAnchorElement)) {
      return undefined;
    }
    try {
      const url = new URL(anchor.href, location.href);
      return /^https?:$/i.test(url.protocol) ? url.href : undefined;
    } catch {
      return undefined;
    }
  }

  function inferManualKind(container: Element, text: string): PageTargetCandidate["kind"] {
    if (container.closest("tr")) {
      return "table_row";
    }
    if (/\b(plan|per user|seat|team|enterprise|starter|pro|business|annual|monthly)\b/i.test(text)) {
      return "pricing_plan";
    }
    const hasPrice = extractManualPrices(text).length > 0;
    if (hasPrice && /\b(product|add to cart|buy now|model|brand|shipping|reviews?|rating|stars?)\b/i.test(text)) {
      return "product";
    }
    if (
      (hasPrice && container.closest("[role='listitem'], li")) ||
      /\b(result|listing|sponsored|seller)\b/i.test(text) ||
      (container.closest("article") && hasPrice)
    ) {
      return "listing";
    }
    return hasPrice ? "price" : "section";
  }

  overlayWindow[overlayStateKey]?.finish({ cancelled: true });
  removeOverlayDom();

  return new Promise((resolve) => {
    let timer: number | undefined;
    let settled = false;
    let currentTarget: Element | undefined;
    const root = document.createElement("div");
    root.id = overlayId;
    root.tabIndex = -1;
    root.style.position = "fixed";
    root.style.left = "16px";
    root.style.top = "16px";
    root.style.zIndex = "2147483647";
    root.style.pointerEvents = "none";
    root.style.fontFamily = "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    root.style.outline = "none";

    const highlight = document.createElement("div");
    highlight.id = highlightId;
    highlight.style.position = "fixed";
    highlight.style.zIndex = "2147483646";
    highlight.style.border = "2px solid #2f8cff";
    highlight.style.borderRadius = "8px";
    highlight.style.background = "rgba(47, 140, 255, 0.08)";
    highlight.style.boxShadow = "0 0 0 1px rgba(255,255,255,0.72), 0 10px 26px rgba(0,0,0,0.22)";
    highlight.style.pointerEvents = "none";
    highlight.style.display = "none";
    highlight.style.transition = "left 80ms ease, top 80ms ease, width 80ms ease, height 80ms ease";

    const stop = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      (event as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation?.();
    };
    const isOverlayNode = (node: EventTarget | null): boolean => {
      return node instanceof Node && (root.contains(node) || highlight.contains(node));
    };
    const suppressUnderlyingPageAction = (event: Event) => {
      if (isOverlayNode(event.target)) {
        return;
      }
      stop(event);
    };
    const handleMousemove = (event: MouseEvent) => {
      if (isOverlayNode(event.target)) {
        return;
      }
      currentTarget = inferManualTarget(event.target instanceof Element ? event.target : undefined);
      updateHighlight();
    };
    const handleScrollOrResize = () => {
      updateHighlight();
    };
    const handleClick = (event: MouseEvent) => {
      if (isOverlayNode(event.target)) {
        return;
      }
      stop(event);
      const selectedElement = currentTarget ?? inferManualTarget(event.target instanceof Element ? event.target : undefined);
      if (!selectedElement) {
        return;
      }
      finish({ selectedTarget: extractManualTarget(selectedElement) });
    };
    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        stop(event);
        finish({ cancelled: true });
        return;
      }
      if (["Enter", " ", "Spacebar", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
        stop(event);
      }
    };
    const suppressedEvents = [
      "dblclick",
      "auxclick",
      "contextmenu",
      "mousedown",
      "mouseup",
      "pointerdown",
      "pointerup",
      "touchstart",
      "touchend"
    ];
    suppressedEvents.forEach((eventName) => {
      document.addEventListener(eventName, suppressUnderlyingPageAction, true);
    });
    document.addEventListener("click", handleClick, true);
    document.addEventListener("mousemove", handleMousemove, true);
    document.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize, true);
    document.addEventListener("keydown", handleKeydown, true);

    function finish(result: TargetOverlayResult) {
      if (settled) {
        return;
      }
      settled = true;
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
      suppressedEvents.forEach((eventName) => {
        document.removeEventListener(eventName, suppressUnderlyingPageAction, true);
      });
      document.removeEventListener("click", handleClick, true);
      document.removeEventListener("mousemove", handleMousemove, true);
      document.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize, true);
      document.removeEventListener("keydown", handleKeydown, true);
      removeOverlayDom();
      if (overlayWindow[overlayStateKey]?.finish === finish) {
        delete overlayWindow[overlayStateKey];
      }
      resolve(result);
    }

    overlayWindow[overlayStateKey] = { finish };

    document.documentElement.appendChild(highlight);
    document.documentElement.appendChild(root);
    root.focus({ preventScroll: true });

    timer = window.setTimeout(() => {
      finish({ cancelled: true });
    }, timeoutMs);

    function updateHighlight() {
      if (!currentTarget || !isVisibleManualElement(currentTarget)) {
        highlight.style.display = "none";
        return;
      }
      const rect = currentTarget.getBoundingClientRect();
      if (rect.bottom < 0 || rect.right < 0 || rect.top > window.innerHeight || rect.left > window.innerWidth) {
        highlight.style.display = "none";
        return;
      }
      highlight.style.display = "block";
      highlight.style.left = `${Math.max(0, Math.round(rect.left))}px`;
      highlight.style.top = `${Math.max(0, Math.round(rect.top))}px`;
      highlight.style.width = `${Math.max(1, Math.round(rect.width))}px`;
      highlight.style.height = `${Math.max(1, Math.round(rect.height))}px`;
    }

    function inferManualTarget(startElement: Element | undefined): Element | undefined {
      if (!startElement) {
        return undefined;
      }

      let current: Element | null = startElement;
      let best: Element | undefined;
      let bestScore = -Infinity;
      while (current && current !== document.body && current !== document.documentElement) {
        if (current instanceof HTMLElement && !isOverlayElement(current) && isVisibleManualElement(current)) {
          const score = scoreManualTarget(current);
          if (score > bestScore) {
            best = current;
            bestScore = score;
          }
        }
        current = current.parentElement;
      }
      return bestScore > -10 ? best : undefined;
    }

    function scoreManualTarget(element: Element): number {
      const rect = element.getBoundingClientRect();
      const text = visibleManualTextFor(element);
      const tagName = element.tagName.toLowerCase();
      const role = element.getAttribute("role")?.toLowerCase() ?? "";
      const className = `${element.className ?? ""}`.toLowerCase();
      const viewportArea = Math.max(1, window.innerWidth * window.innerHeight);
      const areaRatio = (rect.width * rect.height) / viewportArea;
      let score = 0;

      if (tagName === "nav" || tagName === "header" || tagName === "footer" || tagName === "aside" || role === "navigation") {
        return -100;
      }
      if (rect.width < 24 || rect.height < 18) {
        score -= 30;
      }
      if (areaRatio > 0.65 || rect.height > window.innerHeight * 0.9) {
        score -= 45;
      }
      if (tagName === "tr" || role === "row") {
        score += 30;
      }
      if (tagName === "article" || tagName === "li" || role === "listitem") {
        score += 24;
      }
      if (/\b(product|card|listing|result|plan|pricing|offer|item)\b/i.test(className)) {
        score += 22;
      }
      if (extractManualPrices(text).length > 0) {
        score += 36;
      }
      if (inferManualTitle(element, chooseManualPrimaryPrice(extractManualPrices(text), text) ?? "") !== undefined) {
        score += 24;
      }
      if (element.querySelector("a[href], h1, h2, h3, h4, [role='heading']")) {
        score += 16;
      }
      if (tagName === "button" || tagName === "span" || tagName === "img" || tagName === "svg") {
        score -= 18;
      }
      if (text.length >= 20 && text.length <= 1000) {
        score += 10;
      }
      if (text.length > 1600) {
        score -= 30;
      }
      return score;
    }

    function extractManualTarget(element: Element): PageTargetCandidate {
      const text = visibleManualTextFor(element);
      const prices = extractManualPrices(text);
      const price = chooseManualPrimaryPrice(prices, text);
      const title = inferManualTitle(element, price ?? "");
      const nearbyText = clipManualText(text, 360);
      const kind = inferManualKind(element, nearbyText);
      const label = clipManualText([price, title ?? nearbyText].filter(Boolean).join(" - "), 130);
      return {
        id: `manual-${hashManualText([label, nearbyText, elementManualBox(element).x, elementManualBox(element).y].join("|"))}`,
        kind,
        label: label || "Selected page section",
        text: clipManualText(title ?? nearbyText, 220),
        price,
        title,
        url: inferManualUrl(element),
        nearbyText,
        confidence: price || title ? "high" : nearbyText.length >= 20 ? "medium" : "low",
        boundingBox: elementManualBox(element)
      };
    }

    function isOverlayElement(element: Element): boolean {
      return element.id === overlayId || element.id === highlightId || Boolean(element.closest(`#${overlayId}, #${highlightId}`));
    }
  });
}

function clearTargetConfirmationOverlay(): boolean {
  const overlayStateKey = "__knowledgeSidebarTargetOverlay";
  type OverlayState = {
    finish: (result: TargetOverlayResult) => void;
  };
  type OverlayWindow = Window & typeof globalThis & {
    __knowledgeSidebarTargetOverlay?: OverlayState;
  };
  const overlayWindow = window as OverlayWindow;

  overlayWindow[overlayStateKey]?.finish({ cancelled: true });
  document.getElementById("knowledge-sidebar-target-overlay")?.remove();
  delete overlayWindow[overlayStateKey];
  return true;
}

function inspectVisualPageSnapshot(): VisualPageSnapshot {
  function normalizeText(text: string): string {
    return text.replace(/\s+/g, " ").trim();
  }

  function clip(text: string, maxChars: number): string {
    const normalized = normalizeText(text);
    return normalized.length <= maxChars ? normalized : `${normalized.slice(0, maxChars - 1).trim()}...`;
  }

  function selectorHintFor(element: Element): string {
    const tag = element.tagName.toLowerCase();
    const id = element.id ? `#${element.id}` : "";
    const className =
      element instanceof HTMLElement && element.className
        ? String(element.className)
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 2)
            .map((value) => `.${value}`)
            .join("")
        : "";
    return `${tag}${id}${className}`;
  }

  function elementBox(element: Element): VisualBox {
    const rect = element.getBoundingClientRect();
    return {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height)
    };
  }

  function isVisibleElement(element: Element): boolean {
    if (!(element instanceof HTMLElement)) {
      return false;
    }
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
      return false;
    }
    const rect = element.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) {
      return false;
    }
    return rect.bottom >= 0 && rect.right >= 0 && rect.top <= window.innerHeight && rect.left <= window.innerWidth;
  }

  function styleSnapshot(element: Element): VisualElementSnapshot["style"] {
    const style = getComputedStyle(element);
    return {
      display: style.display,
      position: style.position,
      color: style.color,
      backgroundColor: style.backgroundColor,
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      lineHeight: style.lineHeight,
      letterSpacing: style.letterSpacing,
      textAlign: style.textAlign,
      padding: style.padding,
      margin: style.margin,
      border: style.border,
      borderRadius: style.borderRadius,
      boxShadow: style.boxShadow,
      gap: style.gap,
      gridTemplateColumns: style.gridTemplateColumns,
      flexDirection: style.flexDirection,
      alignItems: style.alignItems,
      justifyContent: style.justifyContent
    };
  }

  function directText(element: Element): string {
    return clip(
      Array.from(element.childNodes)
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent ?? "")
        .join(" "),
      180
    );
  }

  function elementLabel(element: Element): string | undefined {
    const aria = element.getAttribute("aria-label");
    const text = directText(element) || normalizeText(element.textContent ?? "");
    const label = aria || text;
    return label ? clip(label, 160) : undefined;
  }

  function snapshotElement(element: Element, index: number): VisualElementSnapshot {
    const children = Array.from(element.children)
      .filter(isVisibleElement)
      .slice(0, 8)
      .map((child, childIndex) => ({
        id: `visual-child-${index}-${childIndex}`,
        tagName: child.tagName.toLowerCase(),
        role: child.getAttribute("role") ?? undefined,
        label: elementLabel(child),
        selectorHint: selectorHintFor(child),
        text: directText(child) || undefined,
        boundingBox: elementBox(child),
        style: styleSnapshot(child)
      }));

    return {
      id: `visual-${index}`,
      tagName: element.tagName.toLowerCase(),
      role: element.getAttribute("role") ?? undefined,
      label: elementLabel(element),
      selectorHint: selectorHintFor(element),
      text: directText(element) || undefined,
      boundingBox: elementBox(element),
      style: styleSnapshot(element),
      children: children.length > 0 ? children : undefined
    };
  }

  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>(
      [
        "header",
        "nav",
        "main",
        "section",
        "article",
        "aside",
        "form",
        "button",
        "a[href]",
        "input",
        "textarea",
        "select",
        "[role]",
        "[class*='card' i]",
        "[class*='panel' i]",
        "[class*='toolbar' i]",
        "[class*='modal' i]",
        "[class*='dialog' i]"
      ].join(",")
    )
  ).filter(isVisibleElement);

  const viewportArea = Math.max(1, window.innerWidth * window.innerHeight);
  const elements = candidates
    .map((element, index) => ({ element, index, box: element.getBoundingClientRect() }))
    .filter(({ box }) => (box.width * box.height) / viewportArea <= 0.9)
    .sort((left, right) => left.box.top - right.box.top || left.box.left - right.box.left)
    .slice(0, 80)
    .map(({ element }, index) => snapshotElement(element, index));

  return {
    title: document.title || "",
    url: location.href,
    viewport: {
      width: window.innerWidth,
      height: window.innerHeight,
      devicePixelRatio: window.devicePixelRatio || 1
    },
    dom: {
      elementCount: candidates.length,
      elements
    }
  };
}

function showVisualElementSelectionOverlay(timeoutMs: number): Promise<VisualSelectionOverlayResult | undefined> {
  const overlayId = "knowledge-sidebar-visual-overlay";
  const highlightId = "knowledge-sidebar-visual-highlight";
  const stateKey = "__knowledgeSidebarVisualOverlay";
  type OverlayState = {
    finish: (result: VisualSelectionOverlayResult | undefined) => void;
  };
  type OverlayWindow = Window & typeof globalThis & {
    __knowledgeSidebarVisualOverlay?: OverlayState;
  };
  const overlayWindow = window as OverlayWindow;

  function normalizeText(text: string): string {
    return text.replace(/\s+/g, " ").trim();
  }

  function clip(text: string, maxChars: number): string {
    const normalized = normalizeText(text);
    return normalized.length <= maxChars ? normalized : `${normalized.slice(0, maxChars - 1).trim()}...`;
  }

  function selectorHintFor(element: Element): string {
    const tag = element.tagName.toLowerCase();
    const id = element.id ? `#${element.id}` : "";
    const className =
      element instanceof HTMLElement && element.className
        ? String(element.className)
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 2)
            .map((value) => `.${value}`)
            .join("")
        : "";
    return `${tag}${id}${className}`;
  }

  function isVisibleElement(element: Element): boolean {
    if (!(element instanceof HTMLElement)) {
      return false;
    }
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
      return false;
    }
    const rect = element.getBoundingClientRect();
    return rect.width >= 8 && rect.height >= 8;
  }

  function elementBox(element: Element): VisualBox {
    const rect = element.getBoundingClientRect();
    return {
      x: Math.max(0, Math.round(rect.left)),
      y: Math.max(0, Math.round(rect.top)),
      width: Math.max(1, Math.round(rect.width)),
      height: Math.max(1, Math.round(rect.height))
    };
  }

  function styleSnapshot(element: Element): VisualElementSnapshot["style"] {
    const style = getComputedStyle(element);
    return {
      display: style.display,
      position: style.position,
      color: style.color,
      backgroundColor: style.backgroundColor,
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      lineHeight: style.lineHeight,
      letterSpacing: style.letterSpacing,
      textAlign: style.textAlign,
      padding: style.padding,
      margin: style.margin,
      border: style.border,
      borderRadius: style.borderRadius,
      boxShadow: style.boxShadow,
      gap: style.gap,
      gridTemplateColumns: style.gridTemplateColumns,
      flexDirection: style.flexDirection,
      alignItems: style.alignItems,
      justifyContent: style.justifyContent
    };
  }

  function directText(element: Element): string {
    return clip(
      Array.from(element.childNodes)
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent ?? "")
        .join(" "),
      220
    );
  }

  function labelFor(element: Element): string | undefined {
    const aria = element.getAttribute("aria-label");
    const text = directText(element) || normalizeText(element.textContent ?? "");
    const label = aria || text;
    return label ? clip(label, 180) : undefined;
  }

  function visibleTextFor(element: Element | null): string {
    if (!element || !(element instanceof HTMLElement) || !isVisibleElement(element)) {
      return "";
    }
    return clip(element.innerText ?? element.textContent ?? "", 1200);
  }

  function outerHtmlSnippet(element: Element): string | undefined {
    const html = element.outerHTML;
    if (!html) {
      return undefined;
    }
    return html.replace(/\s+/g, " ").trim().slice(0, 1200);
  }

  function attributesFor(element: Element): Record<string, string> | undefined {
    const keep = new Set(["id", "class", "role", "aria-label", "aria-labelledby", "data-testid", "type", "name", "href", "src", "alt", "title"]);
    const attributes: Record<string, string> = {};
    for (const attribute of Array.from(element.attributes as Iterable<Attr | [string, string]>).slice(0, 24)) {
      const name = Array.isArray(attribute) ? attribute[0] : attribute.name;
      const value = Array.isArray(attribute) ? attribute[1] : attribute.value;
      if (keep.has(name) || name.startsWith("data-")) {
        attributes[name] = clip(value, 220);
      }
    }
    return Object.keys(attributes).length > 0 ? attributes : undefined;
  }

  function hrefsFor(element: Element): string[] | undefined {
    const anchors = [
      ...(element instanceof HTMLAnchorElement ? [element] : []),
      ...Array.from(element.querySelectorAll<HTMLAnchorElement>("a[href]"))
    ];
    const hrefs = anchors.flatMap((anchor) => {
      try {
        const url = new URL(anchor.href, location.href);
        return /^https?:$/i.test(url.protocol) ? [url.href] : [];
      } catch {
        return [];
      }
    });
    return Array.from(new Set(hrefs)).slice(0, 8);
  }

  function imageUrlsFor(element: Element): string[] | undefined {
    const images = [
      ...(element instanceof HTMLImageElement ? [element] : []),
      ...Array.from(element.querySelectorAll<HTMLImageElement>("img[src]"))
    ];
    const urls = images.flatMap((image) => {
      try {
        const url = new URL(image.currentSrc || image.src, location.href);
        return /^https?:|^data:/i.test(url.protocol) ? [url.href] : [];
      } catch {
        const raw = image.currentSrc || image.src;
        return raw.startsWith("data:") ? [raw.slice(0, 120)] : [];
      }
    });
    return Array.from(new Set(urls)).slice(0, 8);
  }

  function priceTextFor(text: string): string | undefined {
    return text.match(/(?:[$€£]\s?\d[\d,.]*(?:\.\d{2})?(?:\s?(?:\/mo|\/month|per\s+month))?|\b\d[\d,.]*(?:\.\d{2})?\s?(?:usd|eur|gbp|dollars?|\/mo|\/month|per\s+month)\b)/i)?.[0];
  }

  function inferTargetKind(element: Element, text: string): VisualSelectionTarget["kind"] {
    const tag = element.tagName.toLowerCase();
    const role = element.getAttribute("role")?.toLowerCase() ?? "";
    const className = `${element.getAttribute("class") ?? ""}`.toLowerCase();
    const signals = `${tag} ${role} ${className} ${text}`.toLowerCase();
    if (tag === "button" || role === "button") {
      return "button";
    }
    if (tag === "img" || element.querySelector("img")) {
      return "image";
    }
    if (tag === "tr" || role === "row") {
      return "table_row";
    }
    if (/\b(pricing|price|plan|starter|pro|enterprise|per user|per month)\b/.test(signals)) {
      return "pricing_plan";
    }
    if (/\b(product|listing|result|seller|add to cart|buy now)\b/.test(signals)) {
      return "product_listing";
    }
    if (/\b(card|tile)\b/.test(signals)) {
      return "card";
    }
    if (/\b(component|panel|modal|dialog|toolbar)\b/.test(signals)) {
      return "component";
    }
    if (["section", "article", "main", "aside", "header", "footer"].includes(tag)) {
      return "section";
    }
    if (text.length > 0) {
      return "text_block";
    }
    return "element";
  }

  function escapeSelectorValue(value: string): string {
    return value.replace(/["\\]/g, "\\$&");
  }

  function safeSelectorFor(element: Element): string | undefined {
    const tag = element.tagName.toLowerCase();
    if (!tag || tag === "html" || tag === "body") {
      return undefined;
    }

    const id = element.getAttribute("id");
    if (id && /^[A-Za-z][\w-]{1,80}$/.test(id)) {
      return `${tag}#${id}`;
    }

    const dataAttribute = ["data-testid", "data-test", "data-cy", "aria-label", "name"]
      .map((name) => {
        const value = element.getAttribute(name);
        return value && value.length <= 80 ? { name, value } : undefined;
      })
      .find(Boolean);
    if (dataAttribute) {
      return `${tag}[${dataAttribute.name}="${escapeSelectorValue(dataAttribute.value)}"]`;
    }

    const classNames = `${element.getAttribute("class") ?? ""}`
      .split(/\s+/)
      .filter((className) => /^[A-Za-z][\w-]{1,48}$/.test(className))
      .slice(0, 2);
    return classNames.length > 0 ? `${tag}.${classNames.join(".")}` : tag;
  }

  function densityForScopeKind(kind: VisualSelectedScope["kind"]): VisualScopeDensity {
    if (kind === "section" || kind === "main" || kind === "article" || kind === "page_area") {
      return "full";
    }
    if (kind === "button" || kind === "image" || kind === "text_block" || kind === "element" || kind === "unknown") {
      return "compact";
    }
    return "normal";
  }

  function ancestorKindFor(element: Element, text: string): VisualAncestorCandidate["kind"] {
    const tag = element.tagName.toLowerCase();
    const role = element.getAttribute("role")?.toLowerCase() ?? "";
    const className = `${element.getAttribute("class") ?? ""}`.toLowerCase();
    const signals = `${tag} ${role} ${className} ${text}`.toLowerCase();

    if (tag === "tr" || role === "row") {
      return "table_row";
    }
    if (tag === "table" || role === "table" || role === "grid") {
      return "table";
    }
    if (tag === "main" || role === "main") {
      return "main";
    }
    if (tag === "article" || role === "article") {
      return "article";
    }
    if (tag === "form" || role === "form") {
      return "form";
    }
    if (tag === "li" || role === "listitem") {
      return "list_item";
    }
    if (tag === "dialog" || role === "dialog" || role === "alertdialog") {
      return "dialog";
    }
    if (tag === "nav" || role === "navigation") {
      return "nav";
    }
    if (tag === "aside" || role === "complementary") {
      return "aside";
    }
    if (/\b(pricing|price|plan|tier|starter|pro|enterprise)\b/.test(signals)) {
      return "pricing_plan";
    }
    if (/\b(product|listing|result|seller|add to cart|buy now)\b/.test(signals)) {
      return "product_listing";
    }
    if (/\b(card|tile)\b/.test(signals)) {
      return "card";
    }
    if (["section", "header", "footer"].includes(tag)) {
      return "section";
    }
    if (/\b(component|panel|modal|drawer|dialog|toolbar|widget)\b/.test(signals)) {
      return "component";
    }
    return "page_area";
  }

  function confidenceForAncestor(kind: VisualAncestorCandidate["kind"], depth: number): VisualAncestorCandidate["confidence"] {
    if (["table_row", "card", "component", "pricing_plan", "product_listing", "list_item", "form", "dialog"].includes(kind)) {
      return depth <= 4 ? "high" : "medium";
    }
    if (kind === "table" || kind === "section") {
      return depth <= 5 ? "medium" : "low";
    }
    return "low";
  }

  function isMeaningfulAncestor(element: Element, exactElement: Element): boolean {
    const tag = element.tagName.toLowerCase();
    if (tag === "html" || tag === "body" || element === exactElement || !isVisibleElement(element)) {
      return false;
    }

    const role = element.getAttribute("role")?.toLowerCase() ?? "";
    const className = `${element.getAttribute("class") ?? ""}`.toLowerCase();
    const directSemanticTags = new Set(["tr", "table", "section", "main", "article", "form", "li", "dialog", "nav", "aside"]);
    const directSemanticRoles = new Set(["row", "table", "grid", "main", "article", "form", "listitem", "dialog", "alertdialog", "navigation", "complementary"]);

    if (directSemanticTags.has(tag) || directSemanticRoles.has(role)) {
      return true;
    }
    if (/\b(card|tile|component|panel|modal|drawer|dialog|toolbar|widget|table|grid|list|row|section|layout|container|content|shell|page)\b/.test(className)) {
      return true;
    }

    const rect = element.getBoundingClientRect();
    const exactRect = exactElement.getBoundingClientRect();
    const areaRatio = (rect.width * rect.height) / Math.max(1, exactRect.width * exactRect.height);
    const hasControl = Boolean(element.querySelector("button, a, input, select, textarea, img, table, [role='button'], [role='row']"));
    const textLength = normalizeText(element.textContent ?? "").length;
    return tag === "div" && areaRatio >= 2.4 && (hasControl || textLength >= 24);
  }

  function ancestorCandidatesFor(exactElement: Element): VisualAncestorCandidate[] {
    const candidates: VisualAncestorCandidate[] = [];
    const seen = new Set<string>();
    let current = exactElement.parentElement;
    let depth = 1;

    while (current && current !== document.documentElement && candidates.length < 8) {
      if (isMeaningfulAncestor(current, exactElement)) {
        const textPreview = clip(visibleTextFor(current), 520);
        const kind = ancestorKindFor(current, textPreview);
        const box = elementBox(current);
        const selector = safeSelectorFor(current);
        const key = `${kind}:${selector ?? ""}:${box.x}:${box.y}:${box.width}:${box.height}`;
        if (!seen.has(key)) {
          seen.add(key);
          candidates.push({
            kind,
            label: clip(labelFor(current) || textPreview.split(/\s+/).slice(0, 10).join(" ") || selectorHintFor(current) || kind, 180),
            visibleTextPreview: textPreview,
            boundingBox: box,
            selector,
            confidence: confidenceForAncestor(kind, depth)
          });
        }
      }
      current = current.parentElement;
      depth += 1;
    }

    return candidates;
  }

  function selectedScopeFor(element: Element, kind: VisualSelectionTarget["kind"], label: string, visibleText: string): VisualSelectedScope {
    return {
      source: "exact",
      kind,
      label,
      visibleTextPreview: clip(visibleText, 520),
      boundingBox: elementBox(element),
      selector: safeSelectorFor(element),
      confidence: "manual",
      density: densityForScopeKind(kind),
      reason: "Exact clicked element captured from the manual visual selection overlay."
    };
  }

  function classListFor(element: Element): string[] {
    return `${element.getAttribute("class") ?? ""}`.split(/\s+/).map((name) => name.trim()).filter(Boolean);
  }

  function computedStyleSnapshotFor(element: Element): ComputedStyleSnapshot {
    const style = getComputedStyle(element);
    return {
      display: style.display,
      position: style.position,
      boxSizing: style.boxSizing,
      width: style.width,
      height: style.height,
      margin: {
        top: style.marginTop,
        right: style.marginRight,
        bottom: style.marginBottom,
        left: style.marginLeft
      },
      padding: {
        top: style.paddingTop,
        right: style.paddingRight,
        bottom: style.paddingBottom,
        left: style.paddingLeft
      },
      border: {
        topWidth: style.borderTopWidth,
        rightWidth: style.borderRightWidth,
        bottomWidth: style.borderBottomWidth,
        leftWidth: style.borderLeftWidth,
        style: style.borderStyle,
        color: style.borderColor,
        radius: style.borderRadius
      },
      background: {
        color: style.backgroundColor,
        image: style.backgroundImage
      },
      typography: {
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        fontWeight: style.fontWeight,
        lineHeight: style.lineHeight,
        letterSpacing: style.letterSpacing,
        textAlign: style.textAlign,
        textTransform: style.textTransform,
        color: style.color
      },
      layout: {
        flexDirection: style.flexDirection || undefined,
        justifyContent: style.justifyContent || undefined,
        alignItems: style.alignItems || undefined,
        gap: style.gap || undefined,
        gridTemplateColumns: style.gridTemplateColumns || undefined,
        gridTemplateRows: style.gridTemplateRows || undefined,
        gridColumn: style.gridColumn || undefined,
        gridRow: style.gridRow || undefined
      },
      effects: {
        boxShadow: style.boxShadow,
        opacity: style.opacity,
        transform: style.transform,
        filter: style.filter
      },
      overflow: {
        x: style.overflowX,
        y: style.overflowY
      },
      cursor: style.cursor,
      zIndex: style.zIndex,
      whiteSpace: style.whiteSpace
    };
  }

  function childSummaryFor(element: Element): ComponentInspectionPacket["exactElement"]["childSummary"] {
    return {
      childElementCount: element.children.length,
      textNodeCount: Array.from(element.childNodes).filter((node) => node.nodeType === Node.TEXT_NODE && normalizeText(node.textContent ?? "").length > 0).length,
      hasSvg: Boolean(element.querySelector("svg")),
      hasImage: Boolean(element.querySelector("img")),
      hasLink: Boolean(element.querySelector("a[href]")),
      hasButton: Boolean(element.querySelector("button, [role='button']")),
      hasInput: Boolean(element.querySelector("input, select, textarea"))
    };
  }

  function semanticElementFor(element: Element): ComponentInspectionPacket["accessibility"]["semanticElement"] {
    const tag = element.tagName.toLowerCase();
    const role = element.getAttribute("role")?.toLowerCase() ?? "";
    if (tag === "button" || role === "button") return "button";
    if (tag === "a" || role === "link") return "link";
    if (tag === "input") return "input";
    if (tag === "select") return "select";
    if (tag === "textarea") return "textarea";
    if (tag === "td" || tag === "th" || role === "cell" || role === "gridcell" || role === "columnheader" || role === "rowheader") return "table_cell";
    if (tag === "tr" || role === "row") return "table_row";
    if (/^h[1-6]$/.test(tag) || role === "heading") return "heading";
    if (tag === "img" || role === "img") return "image";
    return normalizeText(element.textContent ?? "").length > 0 ? "text" : "generic";
  }

  function ariaAttributesFor(element: Element): Record<string, string> {
    const aria: Record<string, string> = {};
    for (const attribute of Array.from(element.attributes as Iterable<Attr | [string, string]>)) {
      const name = Array.isArray(attribute) ? attribute[0] : attribute.name;
      const value = Array.isArray(attribute) ? attribute[1] : attribute.value;
      if (name.toLowerCase().startsWith("aria-")) {
        aria[name] = value;
      }
    }
    return aria;
  }

  function accessibleNameFor(element: Element): string | undefined {
    const ariaLabel = element.getAttribute("aria-label");
    if (ariaLabel) return normalizeText(ariaLabel);
    const labelledBy = element.getAttribute("aria-labelledby");
    if (labelledBy) {
      const text = labelledBy.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
      if (normalizeText(text)) return normalizeText(text);
    }
    if (element instanceof HTMLImageElement && element.getAttribute("alt")) return normalizeText(element.getAttribute("alt") ?? "");
    return labelFor(element) || undefined;
  }

  function isFocusableElement(element: Element): boolean {
    const tag = element.tagName.toLowerCase();
    const tabIndex = element.getAttribute("tabindex");
    if (tabIndex !== null && Number(tabIndex) >= 0) return true;
    if (element.getAttribute("disabled") !== null || element.getAttribute("aria-disabled") === "true") return false;
    return ["button", "a", "input", "select", "textarea", "summary"].includes(tag) && (tag !== "a" || Boolean(element.getAttribute("href")));
  }

  function ancestorGraphKindFor(element: Element): ComponentInspectionPacket["ancestorGraph"][number]["kind"] {
    const tag = element.tagName.toLowerCase();
    const role = element.getAttribute("role")?.toLowerCase() ?? "";
    const classes = `${element.getAttribute("class") ?? ""}`.toLowerCase();
    if (tag === "td" || tag === "th" || role === "cell" || role === "gridcell") return "cell";
    if (tag === "tr" || role === "row") return "row";
    if (tag === "table" || role === "table" || role === "grid") return "table";
    if (/\b(card|tile|panel)\b/.test(classes)) return "card";
    if (tag === "section" || tag === "article") return "section";
    if (/\b(layout|container|shell|page|grid|stack|cluster)\b/.test(classes)) return "layout";
    if (tag === "nav" || role === "navigation") return "nav";
    if (tag === "form" || role === "form") return "form";
    if (tag === "dialog" || role === "dialog" || role === "alertdialog") return "dialog";
    if (tag === "main" || role === "main") return "main";
    if (tag === "li" || role === "listitem") return "list_item";
    return "unknown";
  }

  function ancestorGraphFor(element: Element): ComponentInspectionPacket["ancestorGraph"] {
    const graph: ComponentInspectionPacket["ancestorGraph"] = [];
    let current: Element | null = element;
    let depth = 0;
    while (current && current !== document.documentElement && graph.length < 10) {
      const kind = ancestorGraphKindFor(current);
      const display = getComputedStyle(current).display || "";
      const isExact = current === element;
      if (isExact || kind !== "unknown" || isMeaningfulAncestor(current, element)) {
        graph.push({
          depth,
          kind,
          tagName: current.tagName.toLowerCase(),
          selector: safeSelectorFor(current),
          classList: classListFor(current),
          role: current.getAttribute("role") ?? undefined,
          label: labelFor(current) || undefined,
          textPreview: clip(visibleTextFor(current), 420),
          boundingBox: elementBox(current),
          layoutDisplay: display,
          confidence: isExact || kind === "cell" || kind === "row" || kind === "table" ? "high" : kind === "unknown" ? "low" : "medium"
        });
      }
      current = current.parentElement;
      depth += 1;
    }
    return graph;
  }

  function nearestLayoutAncestorFor(element: Element): ComponentInspectionPacket["layout"]["nearestLayoutAncestor"] {
    let current = element.parentElement;
    while (current && current !== document.documentElement) {
      const display = getComputedStyle(current).display || "";
      const kind = display.includes("flex")
        ? "flex"
        : display.includes("grid")
          ? "grid"
          : display.includes("table")
            ? "table"
            : display === "block"
              ? "block"
              : display === "inline" || display === "inline-block"
                ? "inline"
                : "unknown";
      if (kind !== "unknown") {
        return {
          selector: safeSelectorFor(current),
          display,
          kind
        };
      }
      current = current.parentElement;
    }
    return undefined;
  }

  function tableContextFor(element: Element): ComponentInspectionPacket["layout"]["tableContext"] | undefined {
    const cell = element.closest("td, th, [role='cell'], [role='gridcell'], [role='columnheader'], [role='rowheader']");
    const row = element.closest("tr, [role='row']");
    const table = element.closest("table, [role='table'], [role='grid']");
    if (!cell && !row && !table) {
      return undefined;
    }
    const rowElement = row ?? cell?.closest("tr, [role='row']");
    const tableElement = table ?? rowElement?.closest("table, [role='table'], [role='grid']");
    const rowCells = rowElement ? Array.from(rowElement.querySelectorAll("td, th, [role='cell'], [role='gridcell'], [role='columnheader'], [role='rowheader']")) : [];
    const rows = tableElement ? Array.from(tableElement.querySelectorAll("tr, [role='row']")) : [];
    const columnIndex = cell ? rowCells.indexOf(cell) : undefined;
    const headerText = tableElement && columnIndex !== undefined && columnIndex >= 0
      ? normalizeText(Array.from(tableElement.querySelectorAll("thead th, [role='columnheader']")).at(columnIndex)?.textContent ?? "")
      : "";
    return {
      rowIndex: rowElement ? rows.indexOf(rowElement) : undefined,
      columnIndex: columnIndex !== undefined && columnIndex >= 0 ? columnIndex : undefined,
      rowCellCount: rowCells.length || undefined,
      tableRowCount: rows.length || undefined,
      tableColumnCount: rows.reduce((max, candidate) => Math.max(max, candidate.querySelectorAll("td, th, [role='cell'], [role='gridcell'], [role='columnheader'], [role='rowheader']").length), 0) || undefined,
      headerText: headerText || undefined
    };
  }

  function selectedInspectionScopeFor(element: Element, target: VisualSelectionTarget): ComponentInspectionPacket["selectedScope"] {
    if (target.selectedScope?.source === "ancestor") {
      if (target.selectedScope.kind === "table_row") return "parent_row";
      if (target.selectedScope.kind === "card" || target.selectedScope.kind === "pricing_plan" || target.selectedScope.kind === "product_listing") return "parent_card";
      if (target.selectedScope.kind === "component") return "parent_component";
      if (target.selectedScope.kind === "section" || target.selectedScope.kind === "main" || target.selectedScope.kind === "article") return "section";
      if (target.selectedScope.kind === "page_area") return "page";
    }
    const tag = element.tagName.toLowerCase();
    if (tag === "section" || tag === "main" || tag === "article") return "section";
    return "exact_element";
  }

  function cssRulesFor(element: Element): ComponentInspectionPacket["cssRules"] & { matchingPseudoRules: NonNullable<ComponentInspectionPacket["interactions"]["matchingPseudoRules"]> } {
    const matchedRules: ComponentInspectionPacket["cssRules"]["matchedRules"] = [];
    const matchingPseudoRules: NonNullable<ComponentInspectionPacket["interactions"]["matchingPseudoRules"]> = [];
    const inaccessibleStylesheets: string[] = [];
    const caveats: string[] = [];
    const pseudos = [":hover", ":focus", ":active", ":disabled"] as const;

    for (const sheet of Array.from((document as Document & { styleSheets?: StyleSheetList }).styleSheets ?? [])) {
      let rules: CSSRuleList;
      try {
        rules = sheet.cssRules;
      } catch {
        inaccessibleStylesheets.push(sheet.href ?? "inline stylesheet");
        continue;
      }
      for (const rule of Array.from(rules).slice(0, 800)) {
        const styleRule = rule as CSSStyleRule;
        if (!("selectorText" in styleRule) || !styleRule.selectorText) {
          continue;
        }
        const selectorText = styleRule.selectorText;
        const baseSelectors = selectorText.split(",").map((selector) => selector.trim()).filter(Boolean);
        for (const selector of baseSelectors) {
          const pseudo = pseudos.find((candidate) => selector.includes(candidate));
          const selectorWithoutPseudo = pseudo ? selector.replaceAll(pseudo, "").trim() : selector;
          try {
            if (selectorWithoutPseudo && element.matches(selectorWithoutPseudo)) {
              if (pseudo) {
                matchingPseudoRules.push({
                  pseudo,
                  selectorText,
                  cssText: clip(styleRule.cssText, 900),
                  sourceHref: sheet.href ?? undefined
                });
              } else {
                matchedRules.push({
                  selectorText,
                  cssText: clip(styleRule.cssText, 900),
                  sourceHref: sheet.href ?? undefined,
                  mediaText: (rule.parentRule as CSSMediaRule | null)?.conditionText,
                  specificityEstimate: selectorSpecificityEstimate(selectorText)
                });
              }
              break;
            }
          } catch {
            caveats.push(`Could not evaluate selector: ${selectorText}`);
            break;
          }
        }
      }
    }

    if (inaccessibleStylesheets.length > 0) {
      caveats.push("Some stylesheets were inaccessible, so matched CSS rule coverage is incomplete.");
    }
    return {
      matchedRules: matchedRules.slice(0, 24),
      matchingPseudoRules: matchingPseudoRules.slice(0, 12),
      inaccessibleStylesheets,
      caveats
    };
  }

  function selectorSpecificityEstimate(selector: string): string {
    const ids = (selector.match(/#/g) ?? []).length;
    const classes = (selector.match(/[.[\]:]/g) ?? []).length;
    const elements = selector.split(/[#.[\]:\s>+~]+/).filter(Boolean).length;
    return `${ids}-${classes}-${elements}`;
  }

  function inspectVisualSelectionTarget(element: Element, target: VisualSelectionTarget): ComponentInspectionPacket {
    const style = computedStyleSnapshotFor(element);
    const css = cssRulesFor(element);
    const tagName = element.tagName.toLowerCase();
    const offsetParent = element instanceof HTMLElement ? element.offsetParent : undefined;
    const siblings = element.parentElement ? Array.from(element.parentElement.children) : [];
    const role = element.getAttribute("role") ?? undefined;
    const focusable = isFocusableElement(element);
    const semanticElement = semanticElementFor(element);
    const href = element instanceof HTMLAnchorElement ? element.href : undefined;
    const inlineHandlerNames = Array.from(element.attributes as Iterable<Attr | [string, string]>)
      .map((attribute) => (Array.isArray(attribute) ? attribute[0] : attribute.name).toLowerCase())
      .filter((name) => name.startsWith("on"));
    const caveats = [
      "Component identity and design intent are interpretations unless backed by DOM, CSS, or workspace matches.",
      "Browser page scripts cannot reliably enumerate all event listeners without DevTools instrumentation."
    ];
    if (css.inaccessibleStylesheets.length > 0) {
      caveats.push("Matched CSS rules are incomplete because at least one stylesheet was inaccessible.");
    }

    return {
      target,
      selectedScope: selectedInspectionScopeFor(element, target),
      exactElement: {
        tagName,
        selector: safeSelectorFor(element),
        text: visibleTextFor(element),
        attributes: attributesFor(element) ?? {},
        classList: classListFor(element),
        htmlSnippet: outerHtmlSnippet(element) ?? "",
        childSummary: childSummaryFor(element)
      },
      ancestorGraph: ancestorGraphFor(element),
      computedStyles: {
        target: style,
        ancestors: ancestorCandidatesFor(element).slice(0, 4).map((candidate) => ({
          selector: candidate.selector,
          kind: candidate.kind,
          styles: {
            display: candidate.selector ? getComputedStyle(document.querySelector(candidate.selector) ?? element).display : undefined
          }
        }))
      },
      layout: {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        boundingBox: elementBox(element),
        offsetParent: offsetParent instanceof Element ? safeSelectorFor(offsetParent) : undefined,
        parentDisplay: element.parentElement ? getComputedStyle(element.parentElement).display : undefined,
        nearestLayoutAncestor: nearestLayoutAncestorFor(element),
        siblingIndex: siblings.indexOf(element),
        siblingCount: siblings.length,
        tableContext: tableContextFor(element)
      },
      accessibility: {
        role,
        name: accessibleNameFor(element),
        focusable,
        tabIndex: element instanceof HTMLElement ? element.tabIndex : undefined,
        aria: ariaAttributesFor(element),
        semanticElement
      },
      interactions: {
        clickable: Boolean(href || tagName === "button" || role === "button" || inlineHandlerNames.length > 0),
        href,
        cursor: style.cursor,
        hasInlineHandler: inlineHandlerNames.length > 0,
        hasPointerCursor: style.cursor === "pointer",
        hasKeyboardFocus: focusable,
        possibleEventListeners: inlineHandlerNames.length > 0 ? inlineHandlerNames : undefined,
        matchingPseudoRules: css.matchingPseudoRules,
        caveats: [
          "Possible event listeners are limited to inline handler attributes and semantic affordances.",
          css.inaccessibleStylesheets.length > 0
            ? "No complete hover/focus/active/disabled conclusion is possible because some stylesheets were inaccessible."
            : "No matching pseudo-rule means none was found in accessible stylesheets, not proof that no dynamic state exists."
        ]
      },
      cssRules: {
        matchedRules: css.matchedRules,
        inaccessibleStylesheets: css.inaccessibleStylesheets,
        caveats: css.caveats
      },
      visual: {
        viewportScreenshotAvailable: false,
        targetCropAvailable: false,
        cropBounds: elementBox(element)
      },
      confidence: {
        dom: "high",
        styles: "high",
        cssRules: css.inaccessibleStylesheets.length > 0 ? "medium" : "high",
        accessibility: "medium",
        interactions: "low",
        componentIdentity: target.ancestorCandidates?.length ? "medium" : "low",
        tokenMapping: "low"
      },
      caveats
    };
  }

  function snapshotElement(element: Element): VisualElementSnapshot {
    const children = Array.from(element.children)
      .filter(isVisibleElement)
      .slice(0, 12)
      .map((child, index) => ({
        id: `selected-child-${index}`,
        tagName: child.tagName.toLowerCase(),
        role: child.getAttribute("role") ?? undefined,
        label: labelFor(child),
        selectorHint: selectorHintFor(child),
        text: directText(child) || undefined,
        boundingBox: elementBox(child),
        style: styleSnapshot(child)
      }));
    return {
      id: `selected-${Date.now().toString(36)}`,
      tagName: element.tagName.toLowerCase(),
      role: element.getAttribute("role") ?? undefined,
      label: labelFor(element),
      selectorHint: selectorHintFor(element),
      text: directText(element) || undefined,
      boundingBox: elementBox(element),
      style: styleSnapshot(element),
      children: children.length > 0 ? children : undefined
    };
  }

  function selectionTargetFor(element: Element): VisualSelectionTarget {
    const visibleText = visibleTextFor(element);
    const nearbyText = clip(
      [
        visibleText,
        visibleTextFor(element.parentElement),
        visibleTextFor(element.closest("section, article, main, [role='main'], li, tr") ?? null)
      ].filter(Boolean).join(" "),
      1600
    );
    const label = labelFor(element) || visibleText.split(/\s+/).slice(0, 12).join(" ") || selectorHintFor(element) || "Selected target";
    const hrefs = hrefsFor(element);
    const imageUrls = imageUrlsFor(element);
    const kind = inferTargetKind(element, visibleText || nearbyText);
    const clippedLabel = clip(label, 180);
    return {
      id: `visual-target-${Date.now().toString(36)}`,
      kind,
      label: clippedLabel,
      visibleText,
      nearbyText,
      htmlSnippet: outerHtmlSnippet(element),
      attributes: attributesFor(element),
      hrefs: hrefs && hrefs.length > 0 ? hrefs : undefined,
      imageUrls: imageUrls && imageUrls.length > 0 ? imageUrls : undefined,
      priceText: priceTextFor(visibleText || nearbyText),
      boundingBox: elementBox(element),
      ancestorCandidates: ancestorCandidatesFor(element),
      selectedScope: selectedScopeFor(element, kind, clippedLabel, visibleText || nearbyText),
      pageUrl: location.href,
      pageTitle: document.title || "",
      selectedAt: new Date().toISOString(),
      confidence: "manual"
    };
  }

  function removeOverlayDom() {
    document.getElementById(overlayId)?.remove();
    document.getElementById(highlightId)?.remove();
  }

  overlayWindow[stateKey]?.finish(undefined);
  removeOverlayDom();

  return new Promise((resolve) => {
    let currentTarget: Element | undefined;
    let timer: number | undefined;
    let settled = false;
    const root = document.createElement("div");
    root.id = overlayId;
    root.tabIndex = -1;
    root.style.position = "fixed";
    root.style.left = "16px";
    root.style.top = "16px";
    root.style.zIndex = "2147483647";
    root.style.pointerEvents = "none";
    root.style.fontFamily = "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

    const label = document.createElement("div");
    label.textContent = "Select UI element";
    label.style.padding = "8px 10px";
    label.style.borderRadius = "8px";
    label.style.background = "rgba(18, 24, 38, 0.92)";
    label.style.color = "white";
    label.style.fontSize = "12px";
    label.style.boxShadow = "0 8px 24px rgba(0,0,0,0.22)";
    root.appendChild(label);

    const highlight = document.createElement("div");
    highlight.id = highlightId;
    highlight.style.position = "fixed";
    highlight.style.zIndex = "2147483646";
    highlight.style.border = "2px solid #10b981";
    highlight.style.borderRadius = "8px";
    highlight.style.background = "rgba(16, 185, 129, 0.10)";
    highlight.style.boxShadow = "0 0 0 1px rgba(255,255,255,0.75), 0 10px 26px rgba(0,0,0,0.20)";
    highlight.style.pointerEvents = "none";
    highlight.style.display = "none";

    const stop = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      (event as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation?.();
    };
    const isOverlayNode = (node: EventTarget | null): boolean => node instanceof Node && (root.contains(node) || highlight.contains(node));
    const suppress = (event: Event) => {
      if (!isOverlayNode(event.target)) {
        stop(event);
      }
    };
    const handleMousemove = (event: MouseEvent) => {
      if (isOverlayNode(event.target)) {
        return;
      }
      currentTarget = event.target instanceof Element ? event.target : undefined;
      updateHighlight();
    };
    const handleClick = (event: MouseEvent) => {
      if (isOverlayNode(event.target)) {
        return;
      }
      stop(event);
      const selected = event.target instanceof Element ? event.target : currentTarget;
      if (!selected) {
        finish(undefined);
        return;
      }
      const visualTarget = selectionTargetFor(selected);
      finish({
        selectedElement: snapshotElement(selected),
        visualTarget,
        componentInspection: inspectVisualSelectionTarget(selected, visualTarget)
      });
    };
    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        stop(event);
        finish(undefined);
      }
    };
    const suppressedEvents = ["dblclick", "auxclick", "contextmenu", "mousedown", "mouseup", "pointerdown", "pointerup", "touchstart", "touchend"];
    suppressedEvents.forEach((eventName) => document.addEventListener(eventName, suppress, true));
    document.addEventListener("mousemove", handleMousemove, true);
    document.addEventListener("click", handleClick, true);
    document.addEventListener("keydown", handleKeydown, true);
    document.addEventListener("scroll", updateHighlight, true);
    window.addEventListener("resize", updateHighlight, true);

    function updateHighlight() {
      if (!currentTarget || !isVisibleElement(currentTarget)) {
        highlight.style.display = "none";
        return;
      }
      const rect = currentTarget.getBoundingClientRect();
      highlight.style.display = "block";
      highlight.style.left = `${Math.max(0, Math.round(rect.left))}px`;
      highlight.style.top = `${Math.max(0, Math.round(rect.top))}px`;
      highlight.style.width = `${Math.max(1, Math.round(rect.width))}px`;
      highlight.style.height = `${Math.max(1, Math.round(rect.height))}px`;
    }

    function finish(result: VisualSelectionOverlayResult | undefined) {
      if (settled) {
        return;
      }
      settled = true;
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
      suppressedEvents.forEach((eventName) => document.removeEventListener(eventName, suppress, true));
      document.removeEventListener("mousemove", handleMousemove, true);
      document.removeEventListener("click", handleClick, true);
      document.removeEventListener("keydown", handleKeydown, true);
      document.removeEventListener("scroll", updateHighlight, true);
      window.removeEventListener("resize", updateHighlight, true);
      removeOverlayDom();
      if (overlayWindow[stateKey]?.finish === finish) {
        delete overlayWindow[stateKey];
      }
      resolve(result);
    }

    overlayWindow[stateKey] = { finish };
    document.documentElement.appendChild(highlight);
    document.documentElement.appendChild(root);
    root.focus({ preventScroll: true });
    timer = window.setTimeout(() => finish(undefined), timeoutMs);
  });
}

function isBrowserToolRuntimeRequest(value: unknown): value is BrowserToolRuntimeRequest {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    value.type === BROWSER_TOOL_MESSAGE_TYPE &&
    "call" in value
  );
}

function isBrowserTabContextRuntimeRequest(value: unknown): value is BrowserTabContextRuntimeRequest {
  if (typeof value !== "object" || value === null || !("type" in value) || value.type !== BROWSER_TAB_CONTEXT_MESSAGE_TYPE) {
    return false;
  }
  if (!("action" in value)) {
    return false;
  }
  if (value.action === "capture_active_tab") {
    return true;
  }
  return (
    value.action === "restore_tab" &&
    "tabId" in value &&
    typeof value.tabId === "number" &&
    Number.isInteger(value.tabId) &&
    value.tabId > 0
  );
}

function isVisualContextRuntimeRequest(value: unknown): value is VisualContextRuntimeRequest {
  if (
    typeof value !== "object" ||
    value === null ||
    !("type" in value) ||
    value.type !== VISUAL_CONTEXT_MESSAGE_TYPE ||
    !("action" in value) ||
    !("intent" in value)
  ) {
    return false;
  }

  const action = value.action;
  const intent = value.intent;
  const validIntent =
    intent === "critique_ui" ||
    intent === "extract_component_spec" ||
    intent === "save_reference" ||
    intent === "compare_to_reference" ||
    intent === "create_implementation_prompt";

  return validIntent && (action === "capture_visual_context" || action === "select_visual_element");
}

function isTargetConfirmationRuntimeRequest(value: unknown): value is TargetConfirmationRuntimeRequest {
  if (
    typeof value !== "object" ||
    value === null ||
    !("type" in value) ||
    value.type !== TARGET_CONFIRMATION_MESSAGE_TYPE ||
    !("action" in value)
  ) {
    return false;
  }

  const action = value.action;
  if (action === "inspect_active_page_targets" || action === "clear_target_overlay") {
    return true;
  }

  if (action !== "confirm_active_page_target" || !("request" in value)) {
    return false;
  }

  const request = value.request;
  return (
    typeof request === "object" &&
    request !== null &&
    "prompt" in request &&
    typeof request.prompt === "string" &&
    "candidates" in request &&
    Array.isArray(request.candidates)
  );
}

function executePageSnapshotScript(tabId: number, maxChars: number): Promise<PageExtractionSnapshot> {
  return executeScriptWithResult(
    tabId,
    extractPageSnapshot,
    [maxChars],
    "page snapshot"
  );
}

function executeRelevantSectionsScript(
  tabId: number,
  targetTerms: string[],
  headings: string[],
  maxChars: number
): Promise<RelevantSectionsResult> {
  return executeScriptWithResult(
    tabId,
    extractRelevantSectionsFromPage,
    [targetTerms, headings, maxChars],
    "relevant page sections"
  );
}

function executeSearchResultScript(tabId: number, maxResults: number): Promise<SearchResultCandidate[]> {
  return executeScriptWithResult(
    tabId,
    extractSearchResults,
    [maxResults],
    "search results"
  );
}

function executeTargetCandidateScript(tabId: number): Promise<PageTargetCandidate[]> {
  return executeScriptWithResult(
    tabId,
    inspectPageTargetCandidates,
    [],
    "target candidate inspection"
  );
}

function executeTargetOverlayScript(
  tabId: number,
  request: TargetConfirmationRequest,
  timeoutMs: number
): Promise<TargetOverlayResult> {
  return executeScriptWithResult(
    tabId,
    showTargetConfirmationOverlay,
    [request, timeoutMs],
    "target confirmation overlay"
  );
}

function executeClearTargetOverlayScript(tabId: number): Promise<boolean> {
  return executeScriptWithResult(
    tabId,
    clearTargetConfirmationOverlay,
    [],
    "target confirmation overlay cleanup"
  );
}

function executeVisualPageSnapshotScript(tabId: number): Promise<VisualPageSnapshot> {
  return executeScriptWithResult(
    tabId,
    inspectVisualPageSnapshot,
    [],
    "visual page snapshot"
  );
}

function executeVisualElementSelectionScript(tabId: number, timeoutMs: number): Promise<VisualSelectionOverlayResult | undefined> {
  return new Promise((resolve, reject) => {
    chrome.scripting.executeScript(
      {
        target: { tabId },
        func: showVisualElementSelectionOverlay,
        args: [timeoutMs]
      },
      (results) => {
        const runtimeError = chrome.runtime.lastError;
        if (runtimeError) {
          reject(new Error(runtimeError.message));
          return;
        }

        resolve(results?.[0]?.result as VisualSelectionOverlayResult | undefined);
      }
    );
  });
}

function normalizeTargetTerms(terms: string[]): string[] {
  return Array.from(
    new Set(
      terms
        .map((term) => term.replace(/\s+/g, " ").trim())
        .filter((term) => term.length >= 3 && term.length <= 80)
    )
  ).slice(0, 24);
}

function mergeExtractionConfidence(
  structureConfidence: PageStructure["extractionConfidence"],
  sectionConfidence: RelevantSectionsResult["extractionConfidence"],
  textChars: number,
  blockers: string[]
): PageStructure["extractionConfidence"] {
  if (blockers.some((blocker) => blocker === "login_wall" || blocker === "access_or_bot_blocker") || textChars < 120) {
    return "low";
  }
  if (structureConfidence === "high" && sectionConfidence !== "low") {
    return "high";
  }
  if (structureConfidence === "low" && sectionConfidence === "low") {
    return "low";
  }
  return "medium";
}
