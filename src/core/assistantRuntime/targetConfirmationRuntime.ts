import {
  TARGET_CONFIRMATION_MESSAGE_TYPE,
  compactSelectedTarget,
  isTargetDependentActivePageResearchPrompt,
  type ActivePageSelectedTarget,
  type PageTargetCandidate,
  type TargetConfirmationRequest,
  type TargetConfirmationRuntimeRequest,
  type TargetConfirmationRuntimeResponse
} from "./pageTargets";

export type ActivePageTargetPreflightResult =
  | {
      status: "proceed";
      selectedTarget?: ActivePageSelectedTarget;
      reason: string;
    }
  | {
      status: "needs_text_confirmation";
      request: TargetConfirmationRequest;
    }
  | {
      status: "cancelled";
      request: TargetConfirmationRequest;
    };

export async function prepareActivePageTargetForResearch(userPrompt: string): Promise<ActivePageTargetPreflightResult> {
  if (!isTargetDependentActivePageResearchPrompt(userPrompt)) {
    return {
      status: "proceed",
      reason: "Prompt does not ask a target-dependent active-page judgment question."
    };
  }

  const request = buildManualTargetConfirmationRequest();
  const overlaySelection = await confirmTargetWithOverlay(request).catch(() => undefined);
  if (!overlaySelection) {
    return {
      status: "needs_text_confirmation",
      request
    };
  }

  if (overlaySelection.cancelled) {
    return {
      status: "cancelled",
      request
    };
  }

  const selectedTarget =
    overlaySelection.selectedTarget ??
    request.candidates.find((candidate) => candidate.id === overlaySelection.selectedCandidateId);
  if (!selectedTarget) {
    return {
      status: "needs_text_confirmation",
      request
    };
  }

  return {
    status: "proceed",
    selectedTarget: compactSelectedTarget(selectedTarget),
    reason: "The user selected a highlighted target on the page."
  };
}

function buildManualTargetConfirmationRequest(): TargetConfirmationRequest {
  return {
    prompt: "Select the item you want me to check",
    candidates: [],
    reason: "Manual hover selection is required for target-dependent active-page research."
  };
}

export async function clearTargetConfirmationOverlay(): Promise<void> {
  await sendTargetRuntimeMessage({
    type: TARGET_CONFIRMATION_MESSAGE_TYPE,
    action: "clear_target_overlay"
  }).catch(() => undefined);
}

async function confirmTargetWithOverlay(
  request: TargetConfirmationRequest
): Promise<{ selectedCandidateId?: string; selectedTarget?: PageTargetCandidate; cancelled?: boolean }> {
  const response = await sendTargetRuntimeMessage({
    type: TARGET_CONFIRMATION_MESSAGE_TYPE,
    action: "confirm_active_page_target",
    request,
    timeoutMs: 45000
  });

  return {
    selectedCandidateId: response.selectedCandidateId,
    selectedTarget: response.selectedTarget,
    cancelled: response.cancelled
  };
}

function sendTargetRuntimeMessage(request: TargetConfirmationRuntimeRequest): Promise<Extract<TargetConfirmationRuntimeResponse, { ok: true }>> {
  return new Promise((resolve, reject) => {
    if (!globalThis.chrome?.runtime?.sendMessage) {
      reject(new Error("Chrome extension messaging is not available."));
      return;
    }

    chrome.runtime.sendMessage(request, (response: TargetConfirmationRuntimeResponse | undefined) => {
      const runtimeError = chrome.runtime.lastError;
      if (runtimeError) {
        reject(new Error(runtimeError.message));
        return;
      }

      if (!response) {
        reject(new Error("Target confirmation runtime did not return a response."));
        return;
      }

      if (!response.ok) {
        reject(new Error(response.error));
        return;
      }

      resolve(response);
    });
  });
}
