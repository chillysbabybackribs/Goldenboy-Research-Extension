import {
  delay,
  executeScriptWithResult,
  getTab,
  waitForTabLoad
} from "./chromeRuntime";

const DEFAULT_PAGE_READY_TIMEOUT_MS = 12000;
const DEFAULT_PAGE_READY_MIN_TEXT_CHARS = 400;
const DEFAULT_PAGE_READY_STABLE_MS = 250;
const PAGE_READY_POLL_MS = 250;

export type PageReadinessSnapshot = {
  title: string;
  url: string;
  readyState: string;
  textChars: number;
  hasText: boolean;
  meetsMinText: boolean;
  textPreview: string;
  detectedBlockers: string[];
  lowValueReason?: string;
};

export type PageReadyResult = {
  ok: boolean;
  tabId: number;
  url: string;
  title?: string;
  readyState?: string;
  textChars?: number;
  waitedMs: number;
  minTextChars: number;
  timeoutMs: number;
  stableMs: number;
  reason?: string;
};

export function resolveReadinessOptions(input?: {
  timeoutMs?: number;
  minTextChars?: number;
  stableMs?: number;
}) {
  return {
    timeoutMs: input?.timeoutMs ?? DEFAULT_PAGE_READY_TIMEOUT_MS,
    minTextChars: input?.minTextChars ?? DEFAULT_PAGE_READY_MIN_TEXT_CHARS,
    stableMs: input?.stableMs ?? DEFAULT_PAGE_READY_STABLE_MS
  };
}

export async function waitForPageReady(
  tabId: number,
  input: {
    timeoutMs?: number;
    minTextChars?: number;
    stableMs?: number;
  }
): Promise<PageReadyResult> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_PAGE_READY_TIMEOUT_MS;
  const minTextChars = input.minTextChars ?? DEFAULT_PAGE_READY_MIN_TEXT_CHARS;
  const stableMs = input.stableMs ?? DEFAULT_PAGE_READY_STABLE_MS;
  const startedAt = Date.now();
  const initialTab = await waitForTabLoad(tabId).catch(() => getTab(tabId));
  let lastUrl = initialTab.url ?? "";
  let stableSince = initialTab.url ? startedAt - stableMs : startedAt;
  let lastSnapshot: PageReadinessSnapshot | null = null;
  let blockerPollCount = 0;
  let lastBlockerSignature = "";

  while (Date.now() - startedAt <= timeoutMs) {
    const snapshot = await executeReadinessScript(tabId, minTextChars);
    lastSnapshot = snapshot;

    if (snapshot.url && snapshot.url !== lastUrl) {
      lastUrl = snapshot.url;
      stableSince = Date.now();
    }

    const stableForMs = Date.now() - stableSince;
    const acceptableReadyState = snapshot.readyState === "interactive" || snapshot.readyState === "complete";
    const urlStable = stableForMs >= stableMs;
    const textReady = snapshot.hasText && snapshot.meetsMinText;
    const detectedBlockers = getReadinessDetectedBlockers(snapshot);
    const blockerSignature = snapshot.lowValueReason
      ? snapshot.lowValueReason
      : detectedBlockers.length > 0
        ? detectedBlockers.join("|")
        : "";

    if (acceptableReadyState && blockerSignature) {
      blockerPollCount = blockerSignature === lastBlockerSignature ? blockerPollCount + 1 : 1;
      lastBlockerSignature = blockerSignature;
    } else {
      blockerPollCount = 0;
      lastBlockerSignature = "";
    }

    if (shouldFailReadinessEarly(snapshot, stableForMs, stableMs, blockerPollCount)) {
      return {
        ok: false,
        tabId,
        url: snapshot.url || initialTab.url || "",
        title: snapshot.title || initialTab.title,
        readyState: snapshot.readyState,
        textChars: snapshot.textChars,
        waitedMs: Date.now() - startedAt,
        minTextChars,
        timeoutMs,
        stableMs,
        reason: buildEarlyReadinessFailureReason(snapshot, minTextChars)
      };
    }

    if (acceptableReadyState && urlStable && textReady) {
      return {
        ok: true,
        tabId,
        url: snapshot.url || initialTab.url || "",
        title: snapshot.title || initialTab.title,
        readyState: snapshot.readyState,
        textChars: snapshot.textChars,
        waitedMs: Date.now() - startedAt,
        minTextChars,
        timeoutMs,
        stableMs,
        reason: snapshot.readyState === "complete" ? undefined : "Page stabilized at interactive state with sufficient visible text."
      };
    }

    if (Date.now() - startedAt >= timeoutMs) {
      break;
    }

    await delay(PAGE_READY_POLL_MS);
  }

  const fallbackTab = await getTab(tabId).catch(() => initialTab);
  return {
    ok: false,
    tabId,
    url: lastSnapshot?.url || fallbackTab.url || initialTab.url || "",
    title: lastSnapshot?.title || fallbackTab.title || initialTab.title,
    readyState: lastSnapshot?.readyState,
    textChars: lastSnapshot?.textChars,
    waitedMs: Date.now() - startedAt,
    minTextChars,
    timeoutMs,
    stableMs,
    reason: buildReadinessFailureReason(lastSnapshot, minTextChars, timeoutMs)
  };
}

function buildReadinessFailureReason(
  snapshot: PageReadinessSnapshot | null,
  minTextChars: number,
  timeoutMs: number
): string {
  if (!snapshot) {
    return `Timed out after ${timeoutMs}ms before readiness data could be collected.`;
  }

  if (!snapshot.hasText) {
    return `Timed out after ${timeoutMs}ms because the page had no visible body text.`;
  }

  if (!snapshot.meetsMinText) {
    return `Timed out after ${timeoutMs}ms with only ${snapshot.textChars} visible characters; wanted at least ${minTextChars}.`;
  }

  return `Timed out after ${timeoutMs}ms while waiting for URL stability or readyState completion.`;
}

function shouldFailReadinessEarly(
  snapshot: PageReadinessSnapshot,
  stableForMs: number,
  stableMs: number,
  blockerPollCount: number
): boolean {
  const stableEnough = stableForMs >= Math.min(Math.max(stableMs, PAGE_READY_POLL_MS), 500);
  if (!stableEnough || blockerPollCount < 2) {
    return false;
  }

  if (snapshot.lowValueReason) {
    return true;
  }

  const detectedBlockers = getReadinessDetectedBlockers(snapshot);

  if (detectedBlockers.includes("removed_or_deleted")) {
    return true;
  }

  const blockingOverlay =
    detectedBlockers.includes("cookie_or_consent_wall") ||
    detectedBlockers.includes("login_wall") ||
    detectedBlockers.includes("access_or_bot_blocker");

  return blockingOverlay && !snapshot.meetsMinText;
}

function buildEarlyReadinessFailureReason(snapshot: PageReadinessSnapshot, minTextChars: number): string {
  if (snapshot.lowValueReason) {
    return snapshot.lowValueReason;
  }

  const detectedBlockers = getReadinessDetectedBlockers(snapshot);

  if (detectedBlockers.includes("removed_or_deleted")) {
    return "Page stabilized on removed or deleted placeholder content.";
  }

  if (detectedBlockers.includes("cookie_or_consent_wall")) {
    return `Page stabilized on a cookie or consent wall before reaching ${minTextChars} visible characters.`;
  }

  if (detectedBlockers.includes("login_wall")) {
    return `Page stabilized on a sign-in wall before reaching ${minTextChars} visible characters.`;
  }

  if (detectedBlockers.includes("access_or_bot_blocker")) {
    return `Page stabilized on an access or bot-check wall before reaching ${minTextChars} visible characters.`;
  }

  return `Page stabilized without enough useful content to reach ${minTextChars} visible characters.`;
}

function getReadinessDetectedBlockers(snapshot: PageReadinessSnapshot): string[] {
  return Array.isArray(snapshot.detectedBlockers) ? snapshot.detectedBlockers : [];
}

function executeReadinessScript(tabId: number, minTextChars: number): Promise<PageReadinessSnapshot> {
  return executeScriptWithResult(
    tabId,
    inspectPageReadiness,
    [minTextChars],
    "readiness data"
  );
}

function inspectPageReadiness(minTextChars: number): PageReadinessSnapshot {
  function normalizeText(text: string): string {
    return text.replace(/\s+/g, " ").trim();
  }

  function clip(text: string, maxChars: number): string {
    const normalized = normalizeText(text);
    return normalized.length <= maxChars ? normalized : `${normalized.slice(0, maxChars - 1).trim()}…`;
  }

  function detectBlockers(text: string): string[] {
    const lower = text.toLowerCase();
    const blockers: string[] = [];
    if (/\b(sign in|log in|create account|continue with google|continue with github)\b/i.test(lower) && text.length < 3000) {
      blockers.push("login_wall");
    }
    if (/\b(cookie|cookies|privacy choices|accept all|consent preferences|cookie preferences)\b/i.test(lower) && text.length < 3000) {
      blockers.push("cookie_or_consent_wall");
    }
    if (/\b(access denied|forbidden|captcha|verify you are human|too many requests)\b/i.test(lower)) {
      blockers.push("access_or_bot_blocker");
    }
    if (/\b(removed by moderator|post has been removed by the moderators|this post was removed|this post has been removed|deleted by user|deleted post|content unavailable)\b/i.test(lower)) {
      blockers.push("removed_or_deleted");
    }
    return Array.from(new Set(blockers));
  }

  function inferLowValueReason(text: string): string | undefined {
    const lower = text.toLowerCase();
    if (
      /\b(removed by moderator|post has been removed by the moderators|this post was removed|this post has been removed|deleted by user|deleted post|content unavailable)\b/i.test(
        lower
      )
    ) {
      return "Page stabilized on removed or deleted placeholder content.";
    }
    return undefined;
  }

  function visibleTextFor(element: Element | null): string {
    if (!element || !(element instanceof HTMLElement)) {
      return "";
    }
    return normalizeText(element.innerText ?? element.textContent ?? "");
  }

  function chooseReadableText(): string {
    return [
      ...Array.from(document.querySelectorAll<HTMLElement>("main, article, [role='main']")),
      document.body
    ]
      .map((element) => visibleTextFor(element))
      .filter((text) => text.length > 0)
      .sort((left, right) => right.length - left.length)[0] ?? "";
  }

  const title = document.title || "";
  const url = location.href;
  const visibleText = chooseReadableText();
  const textChars = visibleText.length;
  const detectedBlockers = detectBlockers(visibleText);

  return {
    title,
    url,
    readyState: document.readyState,
    textChars,
    hasText: textChars > 0,
    meetsMinText: textChars >= minTextChars,
    textPreview: clip(visibleText, 280),
    detectedBlockers,
    lowValueReason: inferLowValueReason(visibleText)
  };
}
