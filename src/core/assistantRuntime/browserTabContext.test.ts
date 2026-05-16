import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BROWSER_TAB_CONTEXT_MESSAGE_TYPE,
  captureOriginalActiveTab,
  restoreOriginalActiveTab
} from "./browserTabContext";

describe("browser tab context helper", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("captures original active tab through an internal runtime message", async () => {
    const sendMessage = vi.fn((_request, callback) => {
      callback({
        ok: true,
        tab: {
          tabId: 11,
          windowId: 2,
          url: "https://example.com/page",
          title: "Example"
        }
      });
    });
    vi.stubGlobal("chrome", {
      runtime: {
        lastError: undefined,
        sendMessage
      }
    });

    await expect(captureOriginalActiveTab()).resolves.toEqual({
      tabId: 11,
      windowId: 2,
      url: "https://example.com/page",
      title: "Example"
    });
    expect(sendMessage.mock.calls[0]?.[0]).toEqual({
      type: BROWSER_TAB_CONTEXT_MESSAGE_TYPE,
      action: "capture_active_tab"
    });
  });

  it("attempts to restore original tab through an internal runtime message", async () => {
    const sendMessage = vi.fn((_request, callback) => {
      callback({ ok: true, restored: true });
    });
    vi.stubGlobal("chrome", {
      runtime: {
        lastError: undefined,
        sendMessage
      }
    });

    await expect(restoreOriginalActiveTab({ tabId: 11, windowId: 2 })).resolves.toBe(true);
    expect(sendMessage.mock.calls[0]?.[0]).toEqual({
      type: BROWSER_TAB_CONTEXT_MESSAGE_TYPE,
      action: "restore_tab",
      tabId: 11,
      windowId: 2
    });
  });
});
