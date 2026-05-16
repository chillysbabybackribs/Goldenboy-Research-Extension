import { describe, expect, it } from "vitest";
import { classifyAssistantIntent } from "./intentRouter";

describe("assistant intent router", () => {
  it.each([
    "what is this page about?",
    "summarize this",
    "explain this page",
    "rewrite this paragraph to sound clearer",
    "what should I click next?"
  ])("classifies %j as active_page_question", (prompt) => {
    expect(classifyAssistantIntent(prompt).intent).toBe("active_page_question");
  });

  it.each([
    "is this pricing good?",
    "is this good pricing?",
    "is this a good price?",
    "is this a good deal?",
    "should I buy this?",
    "is this legit?",
    "compare this with other options",
    "is this still current?",
    "is this worth it?",
    "compare this to alternatives",
    "can I get this cheaper elsewhere?"
  ])("classifies %j as active_page_plus_research", (prompt) => {
    expect(classifyAssistantIntent(prompt).intent).toBe("active_page_plus_research");
  });

  it.each([
    "what are the best AI coding tools right now?",
    "what are people using right now for browser agents?",
    "what are people using right now to automate YouTube shorts?"
  ])("classifies %j as browser_research", (prompt) => {
    expect(classifyAssistantIntent(prompt).intent).toBe("browser_research");
  });

  it.each([
    "write a thank you note",
    "rewrite this paragraph: thanks for taking the time to meet today",
    "explain this concept"
  ])("classifies %j as direct_answer", (prompt) => {
    expect(classifyAssistantIntent(prompt).intent).toBe("direct_answer");
  });

  it("classifies multi-tab comparison as a later intent", () => {
    expect(classifyAssistantIntent("compare my open tabs").intent).toBe("multi_tab_compare_later");
  });

  it("classifies form filling as a later intent", () => {
    expect(classifyAssistantIntent("fill this form").intent).toBe("form_assist_later");
  });

  it("uses the latest user message when passed chat messages", () => {
    expect(
      classifyAssistantIntent([
        { role: "user", content: "write a tagline" },
        { role: "assistant", content: "Sure." },
        { role: "user", content: "what is this page about?" }
      ]).intent
    ).toBe("active_page_question");
  });
});
