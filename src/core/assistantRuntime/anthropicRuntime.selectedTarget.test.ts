import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserToolEvidence, BrowserToolExecutionResult, BrowserToolPlan } from "../browserTools";
import type { BrowserTabContext } from "./browserTabContext";
import type { ActivePageSelectedTarget } from "./pageTargets";

const browserToolMocks = vi.hoisted(() => ({
  executeBrowserToolPlan: vi.fn()
}));

const tabContextMocks = vi.hoisted(() => ({
  captureOriginalActiveTab: vi.fn(),
  restoreOriginalActiveTab: vi.fn()
}));

const anthropicMocks = vi.hoisted(() => ({
  stream: vi.fn(),
  create: vi.fn()
}));

vi.mock("../browserTools", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../browserTools")>();
  return {
    ...actual,
    executeBrowserToolPlan: browserToolMocks.executeBrowserToolPlan
  };
});

vi.mock("./browserTabContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./browserTabContext")>();
  return {
    ...actual,
    captureOriginalActiveTab: tabContextMocks.captureOriginalActiveTab,
    restoreOriginalActiveTab: tabContextMocks.restoreOriginalActiveTab
  };
});

vi.mock("@anthropic-ai/sdk", () => ({
  default: vi.fn().mockImplementation(function MockAnthropic() {
    return {
      messages: {
        create: anthropicMocks.create,
        stream: anthropicMocks.stream
      }
    };
  })
}));

const selectedTarget: ActivePageSelectedTarget = {
  kind: "product",
  price: "$197.00",
  title: "Lenovo IdeaPad Slim 3 Chromebook",
  text: "Lenovo IdeaPad Slim 3 Chromebook $197.00 4GB RAM 64GB storage"
};

const activePageExtractionEvidence: BrowserToolEvidence = {
  callId: "active-page-extract",
  toolName: "browser_extract_page",
  ok: true,
  summary: "Extracted active page.",
  title: "Google Shopping laptop results",
  url: "https://www.google.com/search?q=laptop&tbm=shop",
  text: "Google Shopping laptop results. Lenovo IdeaPad Slim 3 Chromebook $197.00 4GB RAM 64GB storage. HP 14 inch laptop $209.99.",
  textChars: 900,
  pageStructure: {
    title: "Google Shopping laptop results",
    url: "https://www.google.com/search?q=laptop&tbm=shop",
    finalUrl: "https://www.google.com/search?q=laptop&tbm=shop",
    readyState: "complete",
    textChars: 900,
    headings: [{ level: 1, text: "Shopping results" }],
    sectionCandidates: [
      {
        index: 0,
        heading: "Shopping results",
        textChars: 900,
        preview: "Lenovo IdeaPad Slim 3 Chromebook $197.00 4GB RAM 64GB storage."
      }
    ],
    links: [
      {
        text: "Lenovo IdeaPad Slim 3 Chromebook",
        url: "https://store.example.com/lenovo-ideapad-slim-3-chromebook"
      }
    ],
    detectedBlockers: [],
    contentType: "search",
    extractionConfidence: "high"
  },
  matchedSections: [
    {
      heading: "Shopping results",
      matchedTerms: ["Lenovo", "$197.00"],
      text: "Lenovo IdeaPad Slim 3 Chromebook $197.00 4GB RAM 64GB storage.",
      textChars: 70
    }
  ],
  metadata: {
    title: "Google Shopping laptop results",
    description: "Laptop shopping results."
  },
  contentType: "search",
  extractionConfidence: "high"
};

const supplementalResearchEvidence: BrowserToolEvidence = {
  callId: "active-page-research-1-extract-1",
  toolName: "browser_extract_page",
  ok: true,
  summary: "Extracted comparison page.",
  title: "Lenovo IdeaPad Slim 3 Chromebook price comparison",
  url: "https://reviews.example.com/lenovo-ideapad-slim-3-chromebook",
  text: "Lenovo IdeaPad Slim 3 Chromebook price history and reviews show comparable listings around $199 to $249, with common caveats about 4GB RAM.",
  textChars: 138,
  contentType: "article",
  extractionConfidence: "high"
};

describe("active_page_plus_research selected target runtime", () => {
  beforeEach(() => {
    browserToolMocks.executeBrowserToolPlan.mockReset();
    tabContextMocks.captureOriginalActiveTab.mockReset();
    tabContextMocks.restoreOriginalActiveTab.mockReset();
    anthropicMocks.stream.mockReset();
    anthropicMocks.create.mockReset();
  });

  it("still extracts the active page, attaches selectedTarget, seeds research, and restores before synthesis", async () => {
    const order: string[] = [];
    const originalTab: BrowserTabContext = {
      tabId: 7,
      windowId: 2,
      url: "https://www.google.com/search?q=laptop&tbm=shop",
      title: "Google Shopping laptop results"
    };

    tabContextMocks.captureOriginalActiveTab.mockImplementation(async () => {
      order.push("capture");
      return originalTab;
    });
    tabContextMocks.restoreOriginalActiveTab.mockImplementation(async () => {
      order.push("restore");
      return true;
    });
    browserToolMocks.executeBrowserToolPlan.mockImplementation(async (plan: BrowserToolPlan): Promise<BrowserToolExecutionResult> => {
      order.push(`execute:${plan.calls.map((call) => call.name).join(",") || "none"}`);
      if (plan.calls.some((call) => call.name === "browser_wait_for_page_ready")) {
        return {
          plan,
          evidence: [activePageExtractionEvidence]
        };
      }
      return {
        plan,
        evidence: [supplementalResearchEvidence],
        controlledTabId: 55
      };
    });

    anthropicMocks.stream.mockImplementation((input: { messages: Array<{ role: string; content: string }> }) => {
      order.push("stream");
      const stream = {
        on(event: string, callback: (text: string) => void) {
          if (event === "text") {
            expect(JSON.stringify(input.messages)).toContain("Google Shopping laptop results");
            expect(JSON.stringify(input.messages)).toContain("Lenovo IdeaPad Slim 3 Chromebook");
            expect(JSON.stringify(input.messages)).toContain("$197.00");
            callback("I checked the $197 Lenovo IdeaPad Slim 3 Chromebook shown on the page.");
          }
          return stream;
        },
        async finalMessage() {
          return {};
        }
      };
      return stream;
    });

    const { runHybridAssistantTurn } = await import("./anthropicRuntime");
    const response = await runHybridAssistantTurn(
      {
        apiKey: "test-key",
        modelApiId: "claude-test"
      },
      [
        {
          id: "user-1",
          role: "user",
          content: "is this pricing good?",
          createdAt: Date.now()
        }
      ],
      () => undefined,
      {
        selectedTarget
      }
    );

    expect(browserToolMocks.executeBrowserToolPlan.mock.calls.length).toBeGreaterThanOrEqual(2);
    const activePlan = browserToolMocks.executeBrowserToolPlan.mock.calls[0]?.[0] as BrowserToolPlan;
    expect(activePlan.calls.map((call) => call.name)).toEqual(["browser_wait_for_page_ready", "browser_extract_page"]);
    expect(response.plan.calls.map((call) => call.name)).toEqual(["browser_wait_for_page_ready", "browser_extract_page"]);
    expect(response.evidence).toContain(activePageExtractionEvidence);
    expect(response.activePageEvidencePacket).toMatchObject({
      page: {
        title: "Google Shopping laptop results",
        domain: "google.com",
        contentType: "search"
      },
      selectedTarget
    });
    expect(response.activePageResearchSeed?.seedTerms.slice(0, 2)).toEqual([
      "Lenovo IdeaPad Slim 3 Chromebook",
      "$197.00"
    ]);
    expect(response.supplementalResearchPlan?.calls[0]?.input).toMatchObject({
      query: expect.stringContaining("Lenovo IdeaPad Slim 3 Chromebook")
    });
    expect(response.supplementalResearchPlan?.calls[0]?.input).toMatchObject({
      query: expect.stringContaining("$197.00")
    });
    expect(response.originalTab).toEqual(originalTab);
    expect(response.originalTabRestoreAttempted).toBe(true);
    expect(response.originalTabRestored).toBe(true);
    expect(order.indexOf("capture")).toBeLessThan(order.indexOf("execute:browser_wait_for_page_ready,browser_extract_page"));
    expect(order.indexOf("restore")).toBeLessThan(order.indexOf("stream"));
    expect(response.markdown).toContain("$197 Lenovo IdeaPad Slim 3 Chromebook");
  });

  it("forces active-page plus research for selected target follow-ups reused from memory", async () => {
    tabContextMocks.captureOriginalActiveTab.mockResolvedValue({
      tabId: 7,
      windowId: 2,
      url: "https://www.google.com/search?q=laptop&tbm=shop",
      title: "Google Shopping laptop results"
    });
    tabContextMocks.restoreOriginalActiveTab.mockResolvedValue(true);
    browserToolMocks.executeBrowserToolPlan.mockImplementation(async (plan: BrowserToolPlan): Promise<BrowserToolExecutionResult> => {
      if (plan.calls.some((call) => call.name === "browser_wait_for_page_ready")) {
        return {
          plan,
          evidence: [activePageExtractionEvidence]
        };
      }
      return {
        plan,
        evidence: [supplementalResearchEvidence],
        controlledTabId: 55
      };
    });

    anthropicMocks.stream.mockImplementation((input: { messages: Array<{ role: string; content: string }> }) => {
      const serializedMessages = JSON.stringify(input.messages);
      expect(serializedMessages).toContain("reused from the user's earlier manual selection");
      expect(serializedMessages).toContain("selected earlier");
      const stream = {
        on(event: string, callback: (text: string) => void) {
          if (event === "text") {
            callback("Using the $197 Lenovo laptop you selected earlier, reviews are mixed.");
          }
          return stream;
        },
        async finalMessage() {
          return {};
        }
      };
      return stream;
    });

    const { runHybridAssistantTurn } = await import("./anthropicRuntime");
    const response = await runHybridAssistantTurn(
      {
        apiKey: "test-key",
        modelApiId: "claude-test"
      },
      [
        {
          id: "user-1",
          role: "user",
          content: "what about reviews?",
          createdAt: Date.now()
        }
      ],
      () => undefined,
      {
        selectedTarget,
        selectedTargetSource: "memory"
      }
    );

    expect(response.intent).toBe("active_page_plus_research");
    expect(response.intentDecision.reason).toMatch(/reuses the previous selected/i);
    expect(response.activePageEvidencePacket?.selectedTarget).toEqual(selectedTarget);
    expect(response.markdown).toContain("selected earlier");
  });
});
