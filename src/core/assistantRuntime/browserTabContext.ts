export const BROWSER_TAB_CONTEXT_MESSAGE_TYPE = "knowledgeSidebar.browserTabContext";

export type BrowserTabContext = {
  tabId: number;
  windowId?: number;
  url?: string;
  title?: string;
};

type BrowserTabContextRequest =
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

type BrowserTabContextResponse =
  | {
      ok: true;
      tab?: BrowserTabContext;
      restored?: boolean;
    }
  | {
      ok: false;
      error: string;
    };

export async function captureOriginalActiveTab(): Promise<BrowserTabContext | undefined> {
  const response = await sendTabContextMessage({
    type: BROWSER_TAB_CONTEXT_MESSAGE_TYPE,
    action: "capture_active_tab"
  });
  return response.ok ? response.tab : undefined;
}

export async function restoreOriginalActiveTab(tab: BrowserTabContext | undefined): Promise<boolean> {
  if (!tab) {
    return false;
  }

  const response = await sendTabContextMessage({
    type: BROWSER_TAB_CONTEXT_MESSAGE_TYPE,
    action: "restore_tab",
    tabId: tab.tabId,
    windowId: tab.windowId
  });
  return response.ok && response.restored === true;
}

function sendTabContextMessage(request: BrowserTabContextRequest): Promise<BrowserTabContextResponse> {
  return new Promise((resolve) => {
    if (!globalThis.chrome?.runtime?.sendMessage) {
      resolve({ ok: false, error: "Chrome extension messaging is not available." });
      return;
    }

    chrome.runtime.sendMessage(request, (response: BrowserTabContextResponse | undefined) => {
      const runtimeError = chrome.runtime.lastError;
      if (runtimeError) {
        resolve({ ok: false, error: runtimeError.message || "Chrome runtime messaging failed." });
        return;
      }

      resolve(response ?? { ok: false, error: "Tab context runtime did not return a response." });
    });
  });
}
