import type {
  BrowserToolEvidence,
  PageContentType,
  PageMetadata,
  PageStructure,
  RelevantSection,
  SourceCandidateClassification
} from "../browserTools";
import type { ActivePageSelectedTarget } from "./pageTargets";

export type ActivePageEvidenceStatus = "none" | "thin" | "sufficient" | "failed";

export type ActivePageEvidencePacket = {
  page: {
    title?: string;
    url?: string;
    domain?: string;
    contentType?: PageContentType;
    metadata?: PageMetadata;
    structure?: PageStructure;
    sourceClassification?: SourceCandidateClassification;
  };
  relevantSections: RelevantSection[];
  keySignals: string[];
  caveats: string[];
  evidenceStatus: ActivePageEvidenceStatus;
  selectedTarget?: ActivePageSelectedTarget;
};

const MAX_KEY_SIGNALS = 8;
const MAX_SIGNAL_CHARS = 240;

export function buildActivePageEvidencePacket(
  evidence: BrowserToolEvidence[],
  selectedTarget?: ActivePageSelectedTarget
): ActivePageEvidencePacket {
  const extractionEvidence = evidence.filter((entry) => entry.toolName === "browser_extract_page");
  const primary = selectPrimaryPageEvidence(extractionEvidence);
  const failureEvidence = evidence.filter(isFailedPageReadEvidence);

  if (!primary) {
    return {
      page: {},
      relevantSections: [],
      keySignals: [],
      caveats: failureEvidence.length > 0 ? buildFailureCaveats(failureEvidence) : [],
      evidenceStatus: failureEvidence.length > 0 ? "failed" : "none",
      selectedTarget
    };
  }

  const relevantSections = (primary.matchedSections ?? []).slice(0, 6);
  const caveats = buildCaveats(primary, failureEvidence);
  const keySignals = buildKeySignals(primary, relevantSections);
  const evidenceStatus = computeActivePageEvidenceStatus(primary, relevantSections, keySignals, caveats);

  return {
    page: {
      title: primary.title,
      url: primary.url ?? primary.finalUrl ?? primary.selectedUrl,
      domain: inferDomain(primary.url ?? primary.finalUrl ?? primary.selectedUrl),
      contentType: primary.contentType ?? primary.pageStructure?.contentType,
      metadata: primary.metadata,
      structure: primary.pageStructure,
      sourceClassification: primary.sourceClassification
    },
    relevantSections,
    keySignals,
    caveats,
    evidenceStatus,
    selectedTarget
  };
}

function selectPrimaryPageEvidence(extractionEvidence: BrowserToolEvidence[]): BrowserToolEvidence | undefined {
  return (
    extractionEvidence.find((entry) => entry.ok && hasExtractedPageSubstance(entry)) ??
    extractionEvidence.find(hasReadablePageShell) ??
    extractionEvidence[0]
  );
}

function hasExtractedPageSubstance(entry: BrowserToolEvidence): boolean {
  return Boolean(
    (entry.text?.trim().length ?? 0) > 0 ||
      (entry.matchedSections?.length ?? 0) > 0 ||
      entry.metadata?.description ||
      (entry.pageStructure?.textChars ?? 0) > 0
  );
}

function hasReadablePageShell(entry: BrowserToolEvidence): boolean {
  return Boolean(entry.title || entry.url || entry.pageStructure || entry.metadata || (entry.matchedSections?.length ?? 0) > 0);
}

function isFailedPageReadEvidence(entry: BrowserToolEvidence): boolean {
  return (
    !entry.ok &&
    (entry.toolName === "browser_extract_page" ||
      entry.toolName === "browser_wait_for_page_ready" ||
      entry.stage === "extract" ||
      entry.stage === "ready")
  );
}

function computeActivePageEvidenceStatus(
  primary: BrowserToolEvidence,
  relevantSections: RelevantSection[],
  keySignals: string[],
  caveats: string[]
): ActivePageEvidenceStatus {
  if (!primary.ok && !hasReadablePageShell(primary)) {
    return "failed";
  }

  if (primary.errorCode || primary.executeScriptOk === false || primary.extractReturned === false) {
    return "failed";
  }

  const blockers = primary.detectedBlockers ?? primary.pageStructure?.detectedBlockers ?? [];
  const contentType = primary.contentType ?? primary.pageStructure?.contentType;
  const confidence = primary.extractionConfidence ?? primary.pageStructure?.extractionConfidence;
  const textChars = primary.textChars ?? primary.pageStructure?.textChars ?? primary.text?.length ?? 0;
  const hasUsefulSections = relevantSections.some((section) => section.textChars >= 120);
  const hasUsefulStructure = (primary.pageStructure?.headings.length ?? 0) > 0 || (primary.pageStructure?.links.length ?? 0) > 0;
  const hasMetadata = Boolean(primary.metadata?.description || primary.metadata?.title || primary.metadata?.siteName);

  if (contentType === "blank" || blockers.includes("access_or_bot_blocker")) {
    return primary.ok ? "thin" : "failed";
  }

  if (
    primary.ok &&
    confidence !== "low" &&
    (textChars >= 400 || hasUsefulSections || (hasMetadata && hasUsefulStructure && keySignals.length > 0))
  ) {
    return "sufficient";
  }

  if (primary.ok && (textChars >= 120 || hasUsefulSections || hasUsefulStructure || hasMetadata)) {
    return "thin";
  }

  if (!primary.ok && (textChars > 0 || hasUsefulStructure || hasMetadata)) {
    return "thin";
  }

  return caveats.length > 0 ? "thin" : "none";
}

function buildKeySignals(primary: BrowserToolEvidence, relevantSections: RelevantSection[]): string[] {
  const textChars = primary.textChars ?? primary.pageStructure?.textChars ?? primary.text?.length ?? 0;
  const sparseBody = textChars > 0 && textChars < 120;
  const signals = [
    ...relevantSections.map((section) => {
      const headingPrefix = section.heading ? `${section.heading}: ` : "";
      return compactText(`${headingPrefix}${section.text}`, MAX_SIGNAL_CHARS);
    }),
    ...(primary.metadata?.description
      ? [
          `${sparseBody ? "Metadata description only, not article body" : "Description"}: ${compactText(primary.metadata.description, 180)}`
        ]
      : []),
    ...(sparseBody
      ? []
      : [
          ...(primary.pageStructure?.headings ?? []).slice(0, 4).map((heading) => `Heading: ${compactText(heading.text, 140)}`),
          ...(primary.pageStructure?.sectionCandidates ?? [])
            .slice(0, 3)
            .map((section) => `Section: ${compactText(section.heading ?? section.preview, MAX_SIGNAL_CHARS)}`)
        ])
  ].filter(Boolean);

  return Array.from(new Set(signals)).slice(0, MAX_KEY_SIGNALS);
}

function buildCaveats(primary: BrowserToolEvidence, failures: BrowserToolEvidence[]): string[] {
  const caveats = new Set<string>();
  const blockers = primary.detectedBlockers ?? primary.pageStructure?.detectedBlockers ?? [];
  const contentType = primary.contentType ?? primary.pageStructure?.contentType;
  const confidence = primary.extractionConfidence ?? primary.pageStructure?.extractionConfidence;
  const textChars = primary.textChars ?? primary.pageStructure?.textChars ?? primary.text?.length ?? 0;

  if (!primary.ok) {
    caveats.add(primary.reason ?? primary.error ?? primary.summary);
  }
  if (textChars > 0 && textChars < 400) {
    caveats.add(`Only ${textChars} visible characters were extracted.`);
  }
  if (textChars > 0 && textChars < 120 && (primary.metadata?.description || primary.pageStructure)) {
    caveats.add("Only page shell metadata or navigation structure was available; the main page body was not reliably read.");
  }
  if (primary.fallbackUsed) {
    caveats.add("Targeted section extraction fell back to broader page text.");
  }
  if (confidence === "low") {
    caveats.add("Extraction confidence is low.");
  }
  if (contentType === "login") {
    caveats.add("The page appears to require login.");
  }
  if (contentType === "blank") {
    caveats.add("The page appears blank or sparse.");
  }
  if (contentType === "search") {
    caveats.add("The active page appears to be a search results page.");
  }
  for (const blocker of blockers.slice(0, 4)) {
    caveats.add(`Detected page blocker: ${blocker}.`);
  }
  for (const failure of failures.slice(0, 3)) {
    caveats.add(failure.reason ?? failure.error ?? failure.summary);
  }

  return Array.from(caveats).filter(Boolean).map((caveat) => compactText(caveat, 220));
}

function buildFailureCaveats(failures: BrowserToolEvidence[]): string[] {
  return failures
    .slice(0, 4)
    .map((entry) => compactText(entry.reason ?? entry.error ?? entry.summary, 220))
    .filter(Boolean);
}

function compactText(text: string, maxChars: number): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  return normalized.length <= maxChars ? normalized : `${normalized.slice(0, maxChars - 1).trim()}…`;
}

function inferDomain(rawUrl?: string): string | undefined {
  if (!rawUrl) {
    return undefined;
  }
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "");
  } catch {
    return undefined;
  }
}
