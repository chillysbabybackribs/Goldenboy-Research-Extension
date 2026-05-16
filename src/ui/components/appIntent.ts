import {
  classifyAssistantIntent,
  formatCandidateForPrompt,
  type AssistantProgressStatus,
  type TargetConfirmationRequest
} from "../../core/assistantRuntime";

export const welcomeMessage = "Ask me anything. I can help answer questions, search the web, and turn what I find into a clear response.";
export const directPendingMessage = "Thinking...";
export const activePagePendingMessage = "Reading current page";
export const activePagePlusResearchPendingMessage = "Reading the selected item";
export const browserResearchPendingMessage = "Searching sources";
export const targetSelectionInstructionMessage = "Select the item you want me to check";
export const codingPromptPendingMessage = "Building implementation prompt";

const progressStatusMessages = new Set<AssistantProgressStatus>([
  "Using the item you selected earlier",
  "Checking reviews",
  "Checking prices",
  "Checking alternatives",
  "Reading the selected item",
  "Reading current page context",
  "Searching current outside sources",
  "Comparing against outside context",
  "Reading current page",
  "Extracting relevant details",
  "Writing summary",
  "Searching sources",
  "Opening selected sources",
  "Extracting evidence",
  "Searching outside sources",
  "Writing answer"
]);

const pendingMessages = new Set([
  directPendingMessage,
  activePagePendingMessage,
  activePagePlusResearchPendingMessage,
  browserResearchPendingMessage,
  targetSelectionInstructionMessage,
  codingPromptPendingMessage
]);

export function looksLikeWorkspaceSaveRequest(prompt: string): boolean {
  return /\bsave\b/i.test(prompt) && /\b(this|that|answer|report|research|workspace|file|artifact|note)\b/i.test(prompt) && !/\b(prompt|codex)\b/i.test(prompt);
}

export function getPendingMessageForPrompt(prompt: string): string {
  const intent = classifyAssistantIntent(prompt).intent;
  if (intent === "active_page_question") {
    return activePagePendingMessage;
  }
  if (intent === "active_page_plus_research") {
    return activePagePlusResearchPendingMessage;
  }
  if (intent === "browser_research") {
    return browserResearchPendingMessage;
  }
  return directPendingMessage;
}

export function isPendingMessageContent(content: string): boolean {
  return pendingMessages.has(content) || progressStatusMessages.has(content as AssistantProgressStatus);
}

export function looksLikeCodingAgentPromptRequest(prompt: string): boolean {
  return (
    /\b(prompt|implementation\s+prompt|cursor\s+prompt|codex\s+prompt|claude\s+code\s+prompt|coding-agent\s+prompt)\b/i.test(prompt) &&
    /\b(ui|page|screen|component|section|card|layout|visual|style|design|button|image|row|panel|modal|fix|improve|rebuild|implement)\b/i.test(prompt)
  );
}

export function shouldSelectVisualTargetForPrompt(prompt: string): boolean {
  return /\b(this|selected|specific)\s+(section|component|card|part|region|area|element|button|image|row|plan|listing|block|panel|modal)\b/i.test(prompt);
}

export function buildGeneratedPromptPath(): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  return `ai-prompts/ui-fix-${stamp}.md`;
}

export function buildSelectionMemoryPendingMessage(): string {
  return "Using the item you selected earlier";
}

export function buildTargetConfirmationChatPrompt(request: TargetConfirmationRequest): string {
  const guessed = request.candidates.find((candidate) => candidate.id === request.guessedCandidateId);
  if (guessed) {
    return `I found multiple prices/products on this page. I think you mean ${formatCandidateForPrompt(guessed)}. Should I check that one?`;
  }
  return request.prompt;
}
