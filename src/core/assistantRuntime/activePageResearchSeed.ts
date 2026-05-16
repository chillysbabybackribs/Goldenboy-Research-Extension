import type { ActivePageEvidencePacket } from "./activePageEvidence";

export type ActivePageResearchSeed = {
  queries: string[];
  seedTerms: string[];
};

const MAX_QUERIES = 2;
const MAX_QUERY_CHARS = 140;
const MAX_TERMS = 10;

export function buildActivePageResearchSeed(
  userPrompt: string,
  packet: ActivePageEvidencePacket
): ActivePageResearchSeed {
  const seedTerms = collectSeedTerms(userPrompt, packet);
  const core = seedTerms.slice(0, 4).join(" ");
  const judgment = inferJudgmentQuerySuffix(userPrompt);
  const domain = packet.page.domain;
  const queries = unique([
    compactQuery([core, judgment].filter(Boolean).join(" ")),
    compactQuery([core, domain, inferSecondarySuffix(userPrompt)].filter(Boolean).join(" "))
  ])
    .filter((query) => query.length >= 3)
    .slice(0, MAX_QUERIES);

  return {
    queries: queries.length > 0 ? queries : [compactQuery([userPrompt, packet.page.title, domain].filter(Boolean).join(" "))],
    seedTerms
  };
}

function collectSeedTerms(userPrompt: string, packet: ActivePageEvidencePacket): string[] {
  const candidates = [
    packet.selectedTarget?.title,
    packet.selectedTarget?.price,
    packet.selectedTarget?.text,
    packet.selectedTarget?.url,
    packet.page.metadata?.title,
    packet.page.title,
    packet.page.metadata?.siteName,
    packet.page.domain,
    ...extractPriceTerms(packet),
    ...extractNamedTerms(packet),
    userPrompt
  ];

  return unique(
    candidates
      .flatMap((value) => splitUsefulTerms(value))
      .filter((term) => term.length >= 2 && term.length <= 60)
  ).slice(0, MAX_TERMS);
}

function extractPriceTerms(packet: ActivePageEvidencePacket): string[] {
  const text = evidenceText(packet);
  return Array.from(text.matchAll(/(?:[$€£]\s?\d[\d,.]*|\b\d[\d,.]*\s?(?:usd|eur|gbp|dollars?|per\s+month|\/mo|\/month)\b)/gi))
    .map((match) => match[0].replace(/\s+/g, " ").trim())
    .slice(0, 4);
}

function extractNamedTerms(packet: ActivePageEvidencePacket): string[] {
  const headings = packet.page.structure?.headings.map((heading) => heading.text) ?? [];
  const sections = packet.relevantSections.map((section) => section.heading ?? section.text);
  return [...headings, ...sections, ...packet.keySignals]
    .flatMap((text) => {
      const quoted = Array.from(text.matchAll(/["“”']([^"“”']{3,60})["“”']/g)).map((match) => match[1] ?? "");
      const capitalized = Array.from(text.matchAll(/\b[A-Z][A-Za-z0-9+.-]*(?:\s+[A-Z][A-Za-z0-9+.-]*){0,4}\b/g)).map(
        (match) => match[0]
      );
      return [...quoted, ...capitalized];
    })
    .filter((term) => !/^(The|This|That|And|Or|Pricing|Overview|Home|Menu|Search|Google)$/i.test(term))
    .slice(0, 8);
}

function splitUsefulTerms(value: string | undefined): string[] {
  if (!value) {
    return [];
  }
  return value
    .replace(/[|•·]/g, " ")
    .split(/\s{2,}|[-–—]\s+|\s+-\s+|,/)
    .map((term) => term.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function inferJudgmentQuerySuffix(userPrompt: string): string {
  if (/\b(cheaper|deal|expensive|pricing|price)\b/i.test(userPrompt)) {
    return "price comparison current alternatives";
  }
  if (/\b(legit|trustworthy|scam|safe)\b/i.test(userPrompt)) {
    return "reviews legitimacy trust";
  }
  if (/\b(current|still current|outdated)\b/i.test(userPrompt)) {
    return "current status latest official";
  }
  if (/\b(alternatives|better|compare|options)\b/i.test(userPrompt)) {
    return "alternatives comparison reviews";
  }
  if (/\b(buy|worth|choice|choose)\b/i.test(userPrompt)) {
    return "reviews price alternatives";
  }
  return "reviews comparison current";
}

function inferSecondarySuffix(userPrompt: string): string {
  if (/\b(cheaper|deal|expensive|pricing|price)\b/i.test(userPrompt)) {
    return "pricing reviews";
  }
  if (/\b(legit|trustworthy|scam|safe)\b/i.test(userPrompt)) {
    return "review complaints";
  }
  return "alternatives reviews";
}

function evidenceText(packet: ActivePageEvidencePacket): string {
  return [
    packet.selectedTarget?.title,
    packet.selectedTarget?.price,
    packet.selectedTarget?.text,
    packet.page.title,
    packet.page.metadata?.description,
    ...(packet.page.structure?.headings.map((heading) => heading.text) ?? []),
    ...packet.relevantSections.map((section) => section.text),
    ...packet.keySignals
  ]
    .filter(Boolean)
    .join(" ");
}

function compactQuery(query: string): string {
  const normalized = query.replace(/\s+/g, " ").trim();
  return normalized.length <= MAX_QUERY_CHARS ? normalized : normalized.slice(0, MAX_QUERY_CHARS).trim();
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
}
