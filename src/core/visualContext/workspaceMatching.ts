import type {
  ComponentInspectionPacket,
  ComponentSourceFileMatch,
  ComponentTokenMatch
} from "./types";

export type WorkspaceTextFile = {
  path: string;
  content: string;
};

const tokenFilePattern = /(^|\/)(tailwind\.config|theme|tokens?|variables|globals?|design-system|colors?|spacing?)[^/]*\.(css|scss|sass|less|js|cjs|mjs|ts|tsx|json)$/i;
const likelySourceFilePattern = /\.(tsx|jsx|vue|svelte|ts|js|css|scss|sass|less)$/i;

export function matchWorkspaceTokens(
  inspection: ComponentInspectionPacket | undefined,
  files: WorkspaceTextFile[]
): ComponentTokenMatch[] {
  if (!inspection) {
    return [];
  }

  const observed = observedStyleValues(inspection);
  const tokenEntries = files
    .filter((file) => tokenFilePattern.test(file.path))
    .flatMap((file) => extractTokenEntries(file));

  if (observed.length === 0) {
    return [];
  }

  return observed.map((item) => {
    const exact = tokenEntries.find((token) => normalizeValue(token.value) === normalizeValue(item.value));
    if (exact) {
      return {
        observedProperty: item.property,
        observedValue: item.value,
        matchedToken: exact.name,
        tokenValue: exact.value,
        sourceFile: exact.path,
        confidence: "exact"
      };
    }

    const near = tokenEntries.find((token) => isNearColor(token.value, item.value));
    if (near) {
      return {
        observedProperty: item.property,
        observedValue: item.value,
        matchedToken: near.name,
        tokenValue: near.value,
        sourceFile: near.path,
        confidence: "near"
      };
    }

    return {
      observedProperty: item.property,
      observedValue: item.value,
      confidence: "none"
    };
  });
}

export function matchLikelyComponentFiles(
  inspection: ComponentInspectionPacket | undefined,
  files: WorkspaceTextFile[]
): ComponentSourceFileMatch[] {
  if (!inspection) {
    return [];
  }

  const textNeedles = [
    inspection.exactElement.text,
    inspection.target.label,
    inspection.layout.tableContext?.headerText,
    ...inspection.ancestorGraph.map((ancestor) => ancestor.label || ancestor.textPreview)
  ]
    .map((value) => normalizeNeedle(value))
    .filter((value): value is string => Boolean(value && value.length >= 3))
    .slice(0, 12);
  const classNeedles = inspection.exactElement.classList.filter((value) => value.length >= 3).slice(0, 8);

  const matches = files
    .filter((file) => likelySourceFilePattern.test(file.path))
    .flatMap((file) => {
      const content = file.content.toLowerCase();
      const textHits = textNeedles.filter((needle) => content.includes(needle.toLowerCase()));
      const classHits = classNeedles.filter((needle) => content.includes(needle.toLowerCase()));
      if (textHits.length === 0 && classHits.length === 0) {
        return [];
      }
      const confidence: ComponentSourceFileMatch["confidence"] =
        textHits.length >= 2 || (textHits.length >= 1 && classHits.length >= 1)
          ? "high"
          : textHits.length === 1 || classHits.length >= 2
            ? "medium"
            : "low";
      return [{
        path: file.path,
        reason: [
          textHits.length > 0 ? `Matched visible text: ${textHits.slice(0, 3).join(", ")}.` : "",
          classHits.length > 0 ? `Matched class names: ${classHits.slice(0, 3).join(", ")}.` : ""
        ].filter(Boolean).join(" "),
        confidence
      }];
    });

  const seen = new Set<string>();
  return matches.filter((match) => {
    if (seen.has(match.path)) {
      return false;
    }
    seen.add(match.path);
    return true;
  }).slice(0, 12);
}

function observedStyleValues(inspection: ComponentInspectionPacket): Array<{ property: string; value: string }> {
  const style = inspection.computedStyles.target;
  return [
    { property: "typography.color", value: style.typography.color },
    { property: "background.color", value: style.background.color },
    { property: "border.color", value: style.border.color },
    { property: "typography.fontSize", value: style.typography.fontSize },
    { property: "typography.fontWeight", value: style.typography.fontWeight },
    { property: "padding.top", value: style.padding.top },
    { property: "padding.right", value: style.padding.right },
    { property: "border.radius", value: style.border.radius },
    { property: "layout.gap", value: style.layout.gap ?? "" }
  ].filter((item) => item.value && item.value !== "transparent" && item.value !== "rgba(0, 0, 0, 0)");
}

function extractTokenEntries(file: WorkspaceTextFile): Array<{ name: string; value: string; path: string }> {
  const entries: Array<{ name: string; value: string; path: string }> = [];
  const cssVariablePattern = /(--[\w-]+)\s*:\s*([^;{}]+)\s*;/g;
  const quotedKeyValuePattern = /["']?([\w-]+)["']?\s*:\s*["']([^"']+)["']/g;
  const cssVarMatches = file.content.matchAll(cssVariablePattern);
  for (const match of cssVarMatches) {
    entries.push({ name: match[1] ?? "", value: (match[2] ?? "").trim(), path: file.path });
  }
  const keyValueMatches = file.content.matchAll(quotedKeyValuePattern);
  for (const match of keyValueMatches) {
    entries.push({ name: match[1] ?? "", value: (match[2] ?? "").trim(), path: file.path });
  }
  return entries.filter((entry) => entry.name && entry.value).slice(0, 500);
}

function normalizeValue(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function normalizeNeedle(value: string | undefined): string | undefined {
  const normalized = value?.replace(/\s+/g, " ").trim();
  return normalized && normalized.length <= 120 ? normalized : undefined;
}

function isNearColor(tokenValue: string, observedValue: string): boolean {
  const tokenRgb = parseRgb(tokenValue);
  const observedRgb = parseRgb(observedValue);
  if (!tokenRgb || !observedRgb) {
    return false;
  }
  const distance = Math.sqrt(
    (tokenRgb[0] - observedRgb[0]) ** 2 +
    (tokenRgb[1] - observedRgb[1]) ** 2 +
    (tokenRgb[2] - observedRgb[2]) ** 2
  );
  return distance > 0 && distance <= 6;
}

function parseRgb(value: string): [number, number, number] | undefined {
  const rgb = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (rgb) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }
  const hex = value.trim().match(/^#([0-9a-f]{6})$/i);
  if (!hex) {
    return undefined;
  }
  const raw = hex[1] ?? "";
  return [
    Number.parseInt(raw.slice(0, 2), 16),
    Number.parseInt(raw.slice(2, 4), 16),
    Number.parseInt(raw.slice(4, 6), 16)
  ];
}
