import { afterEach, describe, expect, it, vi } from "vitest";

import { prepareActivePageTargetForResearch } from "./targetConfirmationRuntime";
import { TARGET_CONFIRMATION_MESSAGE_TYPE, type TargetConfirmationRuntimeRequest } from "./pageTargets";

describe("target confirmation runtime", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("starts manual target selection directly for target-dependent research prompts", async () => {
    const sendMessage = vi.fn((_request: TargetConfirmationRuntimeRequest, callback: (response: unknown) => void) => {
      callback({
        ok: true,
        selectedTarget: {
          id: "manual-1",
          kind: "product",
          label: "$197.00 - Lenovo IdeaPad Slim 3 Chromebook",
          text: "Lenovo IdeaPad Slim 3 Chromebook",
          price: "$197.00",
          title: "Lenovo IdeaPad Slim 3 Chromebook",
          nearbyText: "Lenovo IdeaPad Slim 3 Chromebook $197.00",
          confidence: "high",
          boundingBox: { x: 40, y: 80, width: 320, height: 180 }
        }
      });
    });
    vi.stubGlobal("chrome", {
      runtime: {
        lastError: undefined,
        sendMessage
      }
    });

    const result = await prepareActivePageTargetForResearch("is this pricing good?");

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0]?.[0]).toEqual(expect.objectContaining({
      type: TARGET_CONFIRMATION_MESSAGE_TYPE,
      action: "confirm_active_page_target",
      request: expect.objectContaining({
        prompt: "Select the item you want me to check",
        candidates: []
      })
    }));
    expect(result).toEqual({
      status: "proceed",
      selectedTarget: {
        kind: "product",
        title: "Lenovo IdeaPad Slim 3 Chromebook",
        price: "$197.00",
        text: "Lenovo IdeaPad Slim 3 Chromebook",
        url: undefined
      },
      reason: "The user selected a highlighted target on the page."
    });
  });

  it("does not open manual selection for non-target-dependent prompts", async () => {
    const sendMessage = vi.fn();
    vi.stubGlobal("chrome", {
      runtime: {
        lastError: undefined,
        sendMessage
      }
    });

    const result = await prepareActivePageTargetForResearch("summarize this page");

    expect(sendMessage).not.toHaveBeenCalled();
    expect(result).toEqual({
      status: "proceed",
      reason: "Prompt does not ask a target-dependent active-page judgment question."
    });
  });
});
