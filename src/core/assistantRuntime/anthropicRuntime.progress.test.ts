import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserToolEvidence, BrowserToolExecutionResult, BrowserToolPlan } from "../browserTools";
import type { AssistantProgressStatus, HybridAssistantTurnOptions } from "./anthropicRuntime";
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

const activePageEvidence: BrowserToolEvidence = {
  callId: "active-page-extract",
  toolName: "browser_extract_page",
  ok: true,
  summary: "Extracted active page.",
  title: "Google Shopping laptop results",
  url: "https://www.google.com/search?q=laptop&tbm=shop",
  text: "Lenovo IdeaPad Slim 3 Chromebook $197.00 4GB RAM 64GB storage.",
  textChars: 900,
  contentType: "search",
  extractionConfidence: "high"
};

const outsideEvidence: BrowserToolEvidence = {
  callId: "outside-extract",
  toolName: "browser_extract_page",
  ok: true,
  summary: "Extracted outside source.",
  title: "Lenovo review",
  url: "https://reviews.example.com/lenovo",
  text: "Reviews say the Lenovo Chromebook is inexpensive but limited by 4GB RAM.",
  textChars: 74,
  contentType: "article",
  extractionConfidence: "high"
};

function mockStream(text = "Done.") {
  anthropicMocks.stream.mockImplementation(() => {
    const stream = {
      on(event: string, callback: (text: string) => void) {
        if (event === "text") {
          callback(text);
        }
        return stream;
      },
      async finalMessage() {
        return {};
      }
    };
    return stream;
  });
}

async function runWithStatuses(
  prompt: string,
  options: HybridAssistantTurnOptions = {}
) {
  const { runHybridAssistantTurn } = await import("./anthropicRuntime");
  const statuses: AssistantProgressStatus[] = [];
  await runHybridAssistantTurn(
    {
      apiKey: "test-key",
      modelApiId: "claude-test"
    },
    [
      {
        id: "user-1",
        role: "user",
        content: prompt,
        createdAt: Date.now()
      }
    ],
    () => undefined,
    {
      ...options,
      onStatus: (status) => {
        statuses.push(status);
      }
    }
  );
  return statuses;
}

describe("assistant progress statuses", () => {
  beforeEach(() => {
    browserToolMocks.executeBrowserToolPlan.mockReset();
    tabContextMocks.captureOriginalActiveTab.mockReset();
    tabContextMocks.restoreOriginalActiveTab.mockReset();
    anthropicMocks.stream.mockReset();
    anthropicMocks.create.mockReset();
    tabContextMocks.captureOriginalActiveTab.mockResolvedValue({
      tabId: 7,
      windowId: 2,
      url: "https://www.google.com/search?q=laptop&tbm=shop",
      title: "Google Shopping laptop results"
    });
    tabContextMocks.restoreOriginalActiveTab.mockResolvedValue(true);
    mockStream();
  });

  it("reports selected-target read, page context, outside search, comparison, and writing stages", async () => {
    browserToolMocks.executeBrowserToolPlan.mockImplementation(async (plan: BrowserToolPlan): Promise<BrowserToolExecutionResult> => ({
      plan,
      evidence: plan.calls.some((call) => call.name === "browser_wait_for_page_ready")
        ? [activePageEvidence]
        : [outsideEvidence],
      controlledTabId: 55
    }));

    const statuses = await runWithStatuses("is this pricing good?", {
      selectedTarget,
      selectedTargetSource: "manual"
    });

    expect(["Select the item you want me to check", ...statuses]).toEqual([
      "Select the item you want me to check",
      "Reading the selected item",
      "Reading current page context",
      "Searching current outside sources",
      "Comparing against outside context",
      "Writing answer"
    ]);
  });

  it("reports previous-target reuse stages with prompt-specific review status", async () => {
    browserToolMocks.executeBrowserToolPlan.mockImplementation(async (plan: BrowserToolPlan): Promise<BrowserToolExecutionResult> => ({
      plan,
      evidence: plan.calls.some((call) => call.name === "browser_wait_for_page_ready")
        ? [activePageEvidence]
        : [outsideEvidence],
      controlledTabId: 55
    }));

    const statuses = await runWithStatuses("what about reviews?", {
      selectedTarget,
      selectedTargetSource: "memory"
    });

    expect(statuses).toEqual([
      "Using the item you selected earlier",
      "Checking reviews",
      "Searching outside sources",
      "Writing answer"
    ]);
  });

  it("reports previous-target reuse stages with prompt-specific price status", async () => {
    browserToolMocks.executeBrowserToolPlan.mockImplementation(async (plan: BrowserToolPlan): Promise<BrowserToolExecutionResult> => ({
      plan,
      evidence: plan.calls.some((call) => call.name === "browser_wait_for_page_ready")
        ? [activePageEvidence]
        : [outsideEvidence],
      controlledTabId: 55
    }));

    const statuses = await runWithStatuses("can I get it cheaper?", {
      selectedTarget,
      selectedTargetSource: "memory"
    });

    expect(statuses).toEqual([
      "Using the item you selected earlier",
      "Checking prices",
      "Searching outside sources",
      "Writing answer"
    ]);
  });

  it("reports active-page-only page reading, detail extraction, and summary stages", async () => {
    browserToolMocks.executeBrowserToolPlan.mockImplementation(async (plan: BrowserToolPlan): Promise<BrowserToolExecutionResult> => ({
      plan,
      evidence: [activePageEvidence]
    }));

    const statuses = await runWithStatuses("what is this page about?");

    expect(statuses).toEqual([
      "Reading current page",
      "Extracting relevant details",
      "Writing summary"
    ]);
  });

  it("reports browser-research source search, opening, extraction, and writing stages", async () => {
    const plan: BrowserToolPlan = {
      version: 1,
      calls: [
        {
          id: "search-1",
          name: "browser_search",
          input: { query: "best laptop reviews 2026" }
        },
        {
          id: "open-1",
          name: "browser_open_tab",
          input: { url: "https://reviews.example.com/best-laptops" }
        },
        {
          id: "extract-1",
          name: "browser_extract_page",
          input: { tabId: 55, maxChars: 7000 }
        }
      ]
    };
    anthropicMocks.create.mockResolvedValue({
      content: [
        {
          type: "text",
          text: JSON.stringify(plan)
        }
      ]
    });
    browserToolMocks.executeBrowserToolPlan.mockImplementation(async (executedPlan: BrowserToolPlan): Promise<BrowserToolExecutionResult> => ({
      plan: executedPlan,
      evidence: [outsideEvidence],
      controlledTabId: 55
    }));

    const statuses = await runWithStatuses("what are the best laptops right now?");

    expect(statuses).toEqual([
      "Searching sources",
      "Opening selected sources",
      "Extracting evidence",
      "Writing answer"
    ]);
  });
});
