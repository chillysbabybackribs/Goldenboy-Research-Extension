import type { ChatMessage } from "../types";

export type AssistantIntent =
  | "active_page_question"
  | "active_page_plus_research"
  | "browser_research"
  | "direct_answer"
  | "multi_tab_compare_later"
  | "form_assist_later"
  | "save_artifact_later";

export type AssistantIntentDecision = {
  intent: AssistantIntent;
  confidence: "high" | "medium" | "low";
  reason: string;
};

type PromptLikeMessage = Pick<ChatMessage, "role" | "content">;

const activePagePatterns: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\b(this|current)\s+(page|site|tab|documentation|docs?|product\s+page|pricing|table)\b/i, reason: "Prompt refers to the current browser page." },
  { pattern: /\b(here|on\s+this\s+site|on\s+this\s+page)\b/i, reason: "Prompt refers to the current browser context." },
  { pattern: /\bwhat\s+am\s+i\s+looking\s+at\b/i, reason: "Prompt asks about the visible page." },
  { pattern: /\b(explain|summarize|summarise)\s+this\b[?.!]*\s*$/i, reason: "Prompt asks to summarize or explain the current page." },
  { pattern: /\b(explain|summarize|summarise)\s+this\s+(page|site|tab|documentation|docs?|product\s+page|pricing|table)\b/i, reason: "Prompt asks to summarize or explain the current page." },
  { pattern: /\bwhat\s+should\s+i\s+click(?:\s+next)?\b/i, reason: "Prompt asks for read-only click guidance from page structure." },
  { pattern: /\b(rewrite|edit|proofread|improve)\s+this\s+(paragraph|text|message|email|copy|draft)\b/i, reason: "Prompt asks to transform text from the current browser context." },
  { pattern: /\bextract\s+(?:the\s+)?important\s+info(?:rmation)?\s+from\s+this\s+page\b/i, reason: "Prompt asks to extract information from the current page." },
  { pattern: /\bturn\s+this\s+page\s+into\s+a\s+checklist\b/i, reason: "Prompt asks to transform the current page." },
  { pattern: /\bwhat\s+are\s+the\s+requirements\s+here\b/i, reason: "Prompt asks about requirements in the current browser context." },
  { pattern: /\bthis\s+form\b/i, reason: "Prompt refers to a visible form." }
];

const activePagePlusResearchPatterns: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\bis\s+this\s+pricing\s+good\b/i, reason: "Prompt asks for a pricing judgment about the active page." },
  { pattern: /\bis\s+this\s+good\s+pricing\b/i, reason: "Prompt asks for a pricing judgment about the active page." },
  { pattern: /\bis\s+this\s+(?:a\s+)?good\s+price\b/i, reason: "Prompt asks for a price judgment about the active page." },
  { pattern: /\bis\s+this\s+(?:a\s+)?good\s+deal\b/i, reason: "Prompt asks for outside deal comparison from the active page." },
  { pattern: /\bshould\s+i\s+buy\s+this\b/i, reason: "Prompt asks for purchase advice about the active page." },
  { pattern: /\bis\s+this\s+(?:legit|trustworthy|worth\s+it|expensive|still\s+current)\b/i, reason: "Prompt asks to validate the active page with outside context." },
  { pattern: /\bis\s+this\s+better\s+than\s+alternatives\b/i, reason: "Prompt asks to compare active-page option against alternatives." },
  { pattern: /\bcompare\s+this\s+to\s+alternatives\b/i, reason: "Prompt asks to compare active-page context with outside alternatives." },
  { pattern: /\bcompare\s+this\s+with\s+(?:other\s+)?options\b/i, reason: "Prompt asks to compare active-page context with outside options." },
  { pattern: /\bcan\s+i\s+get\s+this\s+cheaper\s+elsewhere\b/i, reason: "Prompt asks for outside price comparison." },
  { pattern: /\bis\s+this\s+(?:plan|product|tool|page)\s+a\s+good\s+choice\b/i, reason: "Prompt asks for a judgment about the active page." },
  { pattern: /\bwhat\s+plan\s+should\s+i\s+choose\b/i, reason: "Prompt asks for plan selection using active page and outside context." }
];

const browserResearchPatterns: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\b(search|look\s+up|google|find\s+sources?)\b/i, reason: "Prompt explicitly asks for outside search." },
  { pattern: /\b(latest|current|right\s+now|today|news|recent)\b/i, reason: "Prompt asks for current outside-world information." },
  { pattern: /\bbest\s+(?:tools?|products?|apps?|services?|providers?)\b/i, reason: "Prompt asks for a broad tool landscape." },
  { pattern: /\bwhat\s+are\s+people\s+using\b/i, reason: "Prompt asks for field or market intelligence." },
  { pattern: /\bcompare\s+sources?\b/i, reason: "Prompt asks to compare outside sources." },
  { pattern: /\bpricing\s+across\s+providers\b/i, reason: "Prompt asks for cross-provider research." }
];

const multiTabPatterns = [
  /\b(compare|summarize|summarise|analy[sz]e)\s+(?:my\s+)?(?:open\s+)?tabs\b/i,
  /\b(?:these|all)\s+tabs\b/i
];

const formAssistPatterns = [
  /\b(fill|submit|complete)\s+(?:out\s+)?this\s+form\b/i,
  /\bfill\s+(?:it|this)\s+(?:in|out)\b/i
];

const saveArtifactPatterns = [
  /\b(save|download|export)\s+(?:this|that|the)\s+(?:as\s+)?(?:file|pdf|doc|artifact|note)\b/i
];

const pastedTextTaskPatterns = [
  /\b(rewrite|edit|proofread|summarize|summarise|translate|improve)\s+this\s+(paragraph|text|message|email|copy|draft)\s*:/i,
  /\b(summarize|summarise|rewrite|edit|proofread|translate|improve)\s+this\s*:\s*\S/i
];

export function classifyAssistantIntent(input: string | PromptLikeMessage[]): AssistantIntentDecision {
  const prompt = typeof input === "string" ? input : getLatestUserPrompt(input);
  const normalized = normalizePrompt(prompt);

  if (!normalized) {
    return {
      intent: "direct_answer",
      confidence: "low",
      reason: "No user prompt was available."
    };
  }

  if (matchesAny(normalized, saveArtifactPatterns)) {
    return {
      intent: "save_artifact_later",
      confidence: "high",
      reason: "Prompt asks to save or export an artifact, which is out of scope for this pass."
    };
  }

  if (matchesAny(normalized, multiTabPatterns)) {
    return {
      intent: "multi_tab_compare_later",
      confidence: "high",
      reason: "Prompt asks about multiple open tabs, which is planned for a later phase."
    };
  }

  if (matchesAny(normalized, formAssistPatterns)) {
    return {
      intent: "form_assist_later",
      confidence: "high",
      reason: "Prompt asks for form filling or submission, which is not automated in this pass."
    };
  }

  if (looksLikePastedTextTask(normalized)) {
    return {
      intent: "direct_answer",
      confidence: "high",
      reason: "Prompt includes pasted text to transform rather than a browser-context cue."
    };
  }

  const activePageResearchMatch = activePagePlusResearchPatterns.find(({ pattern }) => pattern.test(normalized));
  if (activePageResearchMatch) {
    return {
      intent: "active_page_plus_research",
      confidence: "high",
      reason: activePageResearchMatch.reason
    };
  }

  if (!looksLikePastedTextTask(normalized)) {
    const activePageMatch = activePagePatterns.find(({ pattern }) => pattern.test(normalized));
    if (activePageMatch) {
      return {
        intent: "active_page_question",
        confidence: "high",
        reason: activePageMatch.reason
      };
    }
  }

  const browserResearchMatch = browserResearchPatterns.find(({ pattern }) => pattern.test(normalized));
  if (browserResearchMatch) {
    return {
      intent: "browser_research",
      confidence: "high",
      reason: browserResearchMatch.reason
    };
  }

  return {
    intent: "direct_answer",
    confidence: "medium",
    reason: "No browser-context or outside-research trigger matched."
  };
}

function getLatestUserPrompt(messages: PromptLikeMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role === "user" && message.content.trim().length > 0) {
      return message.content;
    }
  }
  return "";
}

function normalizePrompt(prompt: string): string {
  return prompt.replace(/\s+/g, " ").trim();
}

function matchesAny(prompt: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(prompt));
}

function looksLikePastedTextTask(prompt: string): boolean {
  return pastedTextTaskPatterns.some((pattern) => pattern.test(prompt));
}
