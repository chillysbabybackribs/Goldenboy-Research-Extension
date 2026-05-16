export type AnthropicModelId = "haiku-4.5" | "sonnet-4.6" | "opus-4.7";

export interface SettingsState {
  apiKey: string;
  model: AnthropicModelId;
}

const STORAGE_KEY = "knowledgeSidebar.aiSettings";

export const anthropicModels: Array<{
  id: AnthropicModelId;
  apiId: string;
  label: string;
  tone: string;
}> = [
  { id: "haiku-4.5", apiId: "claude-haiku-4-5", label: "Haiku 4.5", tone: "Fast" },
  { id: "sonnet-4.6", apiId: "claude-sonnet-4-6", label: "Sonnet 4.6", tone: "Balanced" },
  { id: "opus-4.7", apiId: "claude-opus-4-7", label: "Opus 4.7", tone: "Deep" }
];

export const defaultSettings: SettingsState = {
  apiKey: "",
  model: "haiku-4.5"
};

export function getModelApiId(modelId: AnthropicModelId): string {
  return anthropicModels.find((model) => model.id === modelId)?.apiId ?? anthropicModels[0].apiId;
}

export async function loadSettings(): Promise<SettingsState> {
  if (hasChromeStorage()) {
    return new Promise((resolve) => {
      chrome.storage.local.get([STORAGE_KEY], (result) => {
        resolve(normalizeSettings(result[STORAGE_KEY]));
      });
    });
  }

  const rawSettings = window.localStorage.getItem(STORAGE_KEY);
  return normalizeSettings(rawSettings ? JSON.parse(rawSettings) : null);
}

export async function saveSettings(settings: SettingsState): Promise<void> {
  if (hasChromeStorage()) {
    return new Promise((resolve, reject) => {
      chrome.storage.local.set({ [STORAGE_KEY]: settings }, () => {
        const error = chrome.runtime.lastError;
        if (error) {
          reject(new Error(error.message));
          return;
        }

        resolve();
      });
    });
  }

  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}

function isAnthropicModelId(value: unknown): value is AnthropicModelId {
  return typeof value === "string" && anthropicModels.some((model) => model.id === value);
}

function normalizeSettings(value: unknown): SettingsState {
  if (!value || typeof value !== "object") {
    return defaultSettings;
  }

  const candidate = value as Partial<SettingsState>;
  return {
    apiKey: typeof candidate.apiKey === "string" ? candidate.apiKey : "",
    model: isAnthropicModelId(candidate.model) ? candidate.model : defaultSettings.model
  };
}

function hasChromeStorage(): boolean {
  return Boolean(globalThis.chrome?.storage?.local);
}
