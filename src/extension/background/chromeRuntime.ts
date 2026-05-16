import { type VisualScreenshot } from "../../core/visualContext";

const SCRIPT_RESULT_RETRY_MS = 250;
const SCRIPT_RESULT_RETRY_COUNT = 6;

export function createTab(url: string, active: boolean): Promise<chrome.tabs.Tab> {
  return new Promise((resolve, reject) => {
    chrome.tabs.create({ url, active }, (tab) => {
      resolveOrReject(tab, reject, resolve);
    });
  });
}

export async function activateTab(tabId: number, windowId: number | undefined): Promise<chrome.tabs.Tab> {
  if (windowId !== undefined) {
    await new Promise<void>((resolve) => {
      chrome.windows.update(windowId, { focused: true }, () => {
        resolve();
      });
    });
  }

  return new Promise((resolve, reject) => {
    chrome.tabs.update(tabId, { active: true }, (tab) => {
      resolveOrReject(tab, reject, resolve);
    });
  });
}

export function updateTab(tabId: number, url: string): Promise<chrome.tabs.Tab> {
  return new Promise((resolve, reject) => {
    chrome.tabs.update(tabId, { url }, (tab) => {
      resolveOrReject(tab, reject, resolve);
    });
  });
}

export function waitForTabLoad(tabId: number | undefined): Promise<chrome.tabs.Tab> {
  if (!tabId) {
    return Promise.reject(new Error("Chrome did not return a tab id."));
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const timeoutId = globalThis.setTimeout(() => {
      finish();
      getTab(tabId).then(resolve).catch(reject);
    }, 10000);

    function finish() {
      if (settled) {
        return;
      }

      settled = true;
      globalThis.clearTimeout(timeoutId);
      chrome.tabs.onUpdated.removeListener(listener);
    }

    function listener(updatedTabId: number, changeInfo: chrome.tabs.TabChangeInfo) {
      if (updatedTabId !== tabId || changeInfo.status !== "complete") {
        return;
      }

      finish();
      getTab(tabId).then(resolve).catch(reject);
    }

    chrome.tabs.onUpdated.addListener(listener);
    getTab(tabId)
      .then((tab) => {
        if (tab.status === "complete") {
          finish();
          resolve(tab);
        }
      })
      .catch((error) => {
        finish();
        reject(error);
      });
  });
}

export function getActiveTabId(): Promise<number> {
  return new Promise((resolve, reject) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const runtimeError = chrome.runtime.lastError;
      if (runtimeError) {
        reject(new Error(runtimeError.message));
        return;
      }

      const tabId = tabs[0]?.id;
      if (!tabId) {
        reject(new Error("No active tab is available for extraction."));
        return;
      }

      resolve(tabId);
    });
  });
}

export function getTab(tabId: number): Promise<chrome.tabs.Tab> {
  return new Promise((resolve, reject) => {
    chrome.tabs.get(tabId, (tab) => {
      resolveOrReject(tab, reject, resolve);
    });
  });
}

export function removeTab(tabId: number): Promise<void> {
  return new Promise((resolve, reject) => {
    chrome.tabs.remove(tabId, () => {
      const runtimeError = chrome.runtime.lastError;
      if (runtimeError) {
        reject(new Error(runtimeError.message));
        return;
      }

      resolve();
    });
  });
}

export function executeScriptWithResult<Result, Args extends unknown[]>(
  tabId: number,
  func: (...args: Args) => Result,
  args: Args,
  label: string
): Promise<Awaited<Result>> {
  return executeScriptWithResultAttempt(tabId, func, args, label, 0);
}

export function captureVisualScreenshot(
  windowId: number | undefined,
  width: number,
  height: number
): Promise<VisualScreenshot> {
  return new Promise((resolve, reject) => {
    if (typeof chrome.tabs.captureVisibleTab !== "function") {
      reject(new Error("Screenshot capture is not available in this browser context."));
      return;
    }

    const captureOptions: chrome.extensionTypes.ImageDetails = { format: "png" };
    const handleCapture = (dataUrl: string) => {
      const runtimeError = chrome.runtime.lastError;
      if (runtimeError) {
        reject(new Error(runtimeError.message || "Screenshot capture failed."));
        return;
      }
      if (!dataUrl) {
        reject(new Error("Screenshot capture returned no image data."));
        return;
      }
      resolve({
        kind: "viewport",
        dataUrl,
        mediaType: "image/png",
        width,
        height,
        capturedAt: new Date().toISOString()
      });
    };

    if (typeof windowId === "number") {
      chrome.tabs.captureVisibleTab(windowId, captureOptions, handleCapture);
      return;
    }

    chrome.tabs.captureVisibleTab(captureOptions, handleCapture);
  });
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms));
}

function executeScriptWithResultAttempt<Result, Args extends unknown[]>(
  tabId: number,
  func: (...args: Args) => Result,
  args: Args,
  label: string,
  attempt: number
): Promise<Awaited<Result>> {
  return new Promise((resolve, reject) => {
    chrome.scripting.executeScript(
      { target: { tabId }, func, args },
      (results) => {
        const runtimeError = chrome.runtime.lastError;
        if (runtimeError) {
          reject(new Error(runtimeError.message));
          return;
        }

        const firstResult = results?.[0];
        if (firstResult?.result !== undefined && firstResult.result !== null) {
          resolve(firstResult.result as Awaited<Result>);
          return;
        }

        if (attempt < SCRIPT_RESULT_RETRY_COUNT) {
          globalThis.setTimeout(() => {
            executeScriptWithResultAttempt(tabId, func, args, label, attempt + 1).then(resolve).catch(reject);
          }, SCRIPT_RESULT_RETRY_MS);
          return;
        }

        reject(
          new Error(
            `No ${label} was returned from the target tab after ${attempt + 1} attempts; injection results length was ${results?.length ?? 0}.`
          )
        );
      }
    );
  });
}

function resolveOrReject<T>(value: T | undefined, reject: (error: Error) => void, resolve: (value: T) => void) {
  const runtimeError = chrome.runtime.lastError;
  if (runtimeError) {
    reject(new Error(runtimeError.message));
    return;
  }

  if (value === undefined) {
    reject(new Error("Chrome callback did not return a value."));
    return;
  }

  resolve(value);
}
