import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  executeBrowserToolPlan: vi.fn(),
  captureOriginalActiveTab: vi.fn(),
  restoreOriginalActiveTab: vi.fn()
}));

vi.mock("@anthropic-ai/sdk", () => ({
  default: class MockAnthropic {}
}));

vi.mock("../browserTools", () => ({
  BROWSER_TOOL_PLAN_VERSION: 1,
  executeBrowserToolPlan: mocks.executeBrowserToolPlan,
  normalizeSearchUrl: (url: string) => url,
  parseBrowserToolPlanJson: vi.fn(),
  scoreSearchResultCandidate: vi.fn(),
  selectSearchResultCandidates: vi.fn()
}));

vi.mock("./browserTabContext", () => ({
  captureOriginalActiveTab: mocks.captureOriginalActiveTab,
  restoreOriginalActiveTab: mocks.restoreOriginalActiveTab
}));

import { runHybridAssistantTurn } from "./anthropicRuntime";

describe("active-page plus research tab restoration", () => {
  beforeEach(() => {
    mocks.executeBrowserToolPlan.mockReset();
    mocks.captureOriginalActiveTab.mockReset();
    mocks.restoreOriginalActiveTab.mockReset();
  });

  it("restores the original tab when active-page evidence collection fails", async () => {
    const originalTab = {
      tabId: 7,
      windowId: 2,
      url: "https://shop.example.com/item",
      title: "Original product page"
    };

    mocks.captureOriginalActiveTab.mockResolvedValue(originalTab);
    mocks.restoreOriginalActiveTab.mockResolvedValue(true);
    mocks.executeBrowserToolPlan.mockRejectedValue(new Error("active page read failed"));

    await expect(
      runHybridAssistantTurn(
        {
          apiKey: "test-key",
          modelApiId: "claude-test"
        },
        [{ id: "message-1", role: "user", content: "is this a good deal?", createdAt: 1 }],
        vi.fn()
      )
    ).rejects.toThrow("active page read failed");

    expect(mocks.captureOriginalActiveTab).toHaveBeenCalledTimes(1);
    expect(mocks.restoreOriginalActiveTab).toHaveBeenCalledTimes(1);
    expect(mocks.restoreOriginalActiveTab).toHaveBeenCalledWith(originalTab);
  });
});
