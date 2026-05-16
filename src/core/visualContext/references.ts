import type { UIReference, VisualContextPacket } from "./types";

const VISUAL_REFERENCES_STORAGE_KEY = "knowledge-sidebar.visualReferences.v1";
const MAX_REFERENCES = 24;

export function buildReferenceFromPacket(packet: VisualContextPacket, notes?: string): UIReference {
  const title =
    packet.selectedElement?.label ||
    packet.selectedElement?.text ||
    packet.page.title ||
    packet.page.url ||
    "Visual reference";
  return {
    id: `ref-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    type: packet.selectedElement ? "element" : "page",
    title: compactText(title, 90),
    sourceUrl: packet.page.url,
    capturedAt: new Date().toISOString(),
    thumbnailDataUrl: packet.screenshot?.dataUrl,
    page: packet.page,
    selectedElement: packet.selectedElement,
    notes,
    tags: inferReferenceTags(packet)
  };
}

export async function loadVisualReferences(): Promise<UIReference[]> {
  return new Promise((resolve) => {
    if (!globalThis.chrome?.storage?.local) {
      resolve([]);
      return;
    }

    chrome.storage.local.get([VISUAL_REFERENCES_STORAGE_KEY], (result) => {
      const references = result[VISUAL_REFERENCES_STORAGE_KEY];
      resolve(Array.isArray(references) ? references.filter(isUIReference).slice(0, MAX_REFERENCES) : []);
    });
  });
}

export async function saveVisualReferences(references: UIReference[]): Promise<void> {
  const next = references.filter(isUIReference).slice(0, MAX_REFERENCES);
  return new Promise((resolve, reject) => {
    if (!globalThis.chrome?.storage?.local) {
      resolve();
      return;
    }

    chrome.storage.local.set({ [VISUAL_REFERENCES_STORAGE_KEY]: next }, () => {
      const runtimeError = chrome.runtime?.lastError;
      if (runtimeError) {
        reject(new Error(runtimeError.message || "Unable to save visual references."));
        return;
      }
      resolve();
    });
  });
}

export function addVisualReference(references: UIReference[], reference: UIReference): UIReference[] {
  return [reference, ...references.filter((item) => item.id !== reference.id)].slice(0, MAX_REFERENCES);
}

function isUIReference(value: unknown): value is UIReference {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as UIReference;
  return typeof candidate.id === "string" && typeof candidate.title === "string" && typeof candidate.capturedAt === "string";
}

function inferReferenceTags(packet: VisualContextPacket): string[] {
  const tags = new Set<string>();
  if (packet.selectedElement) {
    tags.add("element");
    if (packet.selectedElement.role) {
      tags.add(packet.selectedElement.role);
    }
    tags.add(packet.selectedElement.tagName.toLowerCase());
  } else {
    tags.add("page");
  }
  return Array.from(tags).slice(0, 4);
}

function compactText(text: string, maxChars: number): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  return normalized.length <= maxChars ? normalized : `${normalized.slice(0, maxChars - 1).trim()}...`;
}
