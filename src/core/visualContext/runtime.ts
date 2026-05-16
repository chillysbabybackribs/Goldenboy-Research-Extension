import {
  VISUAL_CONTEXT_MESSAGE_TYPE,
  type UIReference,
  type VisualContextIntent,
  type VisualContextRuntimeRequest,
  type VisualContextRuntimeResponse,
  type VisualContextPacket
} from "./types";

export async function captureVisualContext(input: {
  intent: VisualContextIntent;
  includeScreenshot?: boolean;
  references?: UIReference[];
}): Promise<VisualContextPacket> {
  return sendVisualContextMessage({
    type: VISUAL_CONTEXT_MESSAGE_TYPE,
    action: "capture_visual_context",
    intent: input.intent,
    includeScreenshot: input.includeScreenshot ?? true,
    references: input.references
  });
}

export async function selectVisualElement(input: {
  intent: VisualContextIntent;
  includeScreenshot?: boolean;
  timeoutMs?: number;
  references?: UIReference[];
}): Promise<VisualContextPacket> {
  return sendVisualContextMessage({
    type: VISUAL_CONTEXT_MESSAGE_TYPE,
    action: "select_visual_element",
    intent: input.intent,
    includeScreenshot: input.includeScreenshot ?? true,
    timeoutMs: input.timeoutMs,
    references: input.references
  });
}

function sendVisualContextMessage(request: VisualContextRuntimeRequest): Promise<VisualContextPacket> {
  return new Promise((resolve, reject) => {
    if (!globalThis.chrome?.runtime?.sendMessage) {
      reject(new Error("Chrome extension messaging is not available."));
      return;
    }

    chrome.runtime.sendMessage(request, (response: VisualContextRuntimeResponse | undefined) => {
      const runtimeError = chrome.runtime.lastError;
      if (runtimeError) {
        reject(new Error(runtimeError.message || "Chrome runtime messaging failed."));
        return;
      }

      if (!response) {
        reject(new Error("Visual context runtime did not return a response."));
        return;
      }

      if (!response.ok) {
        reject(new Error(response.error));
        return;
      }

      resolve(response.packet);
    });
  });
}
