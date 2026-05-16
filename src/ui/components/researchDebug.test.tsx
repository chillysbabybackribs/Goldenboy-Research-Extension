import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ResearchDebugData } from "./researchDebug";
import {
  ResearchDebugPanel,
  ResearchSourceList,
  buildCompactResearchSources,
  buildResearchDebugSnapshot,
  stripEvidenceSection
} from "./researchDebug";

const packet = {
  summary: {
    extractedSourceCount: 2,
    searchCandidateCount: 9,
    failedExtractionCount: 1,
    evidenceStatus: "partial",
    payloadStats: {
      rawEvidenceChars: 8200,
      compactEvidenceChars: 2400,
      extractedTextChars: 6100
    }
  },
  extractedSources: [
    {
      evidenceType: "extracted_page",
      title: "n8n blog",
      url: "https://blog.n8n.io/post",
      domain: "blog.n8n.io",
      sourceType: "official/product",
      contribution: "Product positioning and feature claims.",
      compactNote: "Product positioning and feature claims.",
      publishedDate: "2025-11-01",
      keySignals: ["Product positioning and feature claims."],
      relevantExcerpts: ["Product positioning and feature claims."]
    },
    {
      evidenceType: "extracted_page",
      title: "",
      url: "https://reddit.com/r/n8n/comments/example",
      domain: "",
      sourceType: "community discussion",
      contribution: "Practitioner anecdotes and real-world friction or workflow signal.",
      compactNote: "Community/anecdotal signal; not verified as universal fact.",
      keySignals: ["Community/anecdotal signal; not verified as universal fact."],
      relevantExcerpts: ["Community/anecdotal signal; not verified as universal fact."]
    }
  ],
  searchCandidates: [],
  failures: []
} satisfies ResearchDebugData["synthesisEvidencePacket"];

const debugPacket: ResearchDebugData["synthesisEvidencePacket"] = {
  ...packet,
  summary: {
    ...packet.summary,
    extractedSourceCount: 3
  },
  extractedSources: [
    ...packet.extractedSources,
    {
      evidenceType: "extracted_page",
      title: "Vendor comparison",
      url: "https://vendor.example/compare",
      domain: "vendor.example",
      sourceType: "vendor comparison",
      contribution: "Vendor-authored claims about alternatives, workflows, or tradeoffs.",
      compactNote: "Vendor-authored claims about alternatives, workflows, or tradeoffs.",
      relevantExcerpts: ["Vendor comparison details."],
      keySignals: ["Vendor perspective: Vendor comparison details."]
    }
  ]
};

const debugData: ResearchDebugData = {
  intent: "browser_research",
  plan: {
    version: 1,
    reason: "Search once and extract the most relevant sources.",
    calls: [
      {
        id: "search-1",
        name: "browser_search",
        input: { query: "n8n vs zapier" }
      }
    ]
  },
  gapReport: {
    shouldRunSecondPass: false,
    reason: "Partial evidence available.",
    evidenceStatus: "partial",
    missingEvidence: [],
    underCoveredQuestions: [],
    weakClaims: [],
    failedExtractions: [
      {
        url: "https://failed.example/page",
        domain: "failed.example",
        stage: "extract",
        reason: "Timed out waiting for visible text.",
        retryable: true
      }
    ],
    alreadyCoveredDomains: [],
    alreadyCoveredSourceFamilies: [],
    attemptedUrls: [],
    attemptedDomains: [],
    priorSearchQueries: [],
    suggestedNextQueries: [],
    suggestedExtractionTargets: []
  },
  evidence: [],
  synthesisEvidencePacket: debugPacket,
  diagnostics: "Raw diagnostics text",
  totalLatencyMs: 1840,
  approxInputTokens: 5321,
  approxOutputTokens: 1124
  };

describe("research debug UI", () => {
  it("renders the source list collapsed by default with compact metadata", () => {
    const markup = renderToStaticMarkup(<ResearchSourceList packet={packet} />);

    expect(markup).toContain("Sources used · 2");
    expect(markup).not.toContain("<details open");
    expect(markup).toContain("n8n blog");
    expect(markup).toContain("blog.n8n.io");
    expect(markup).toContain("official/product");
    expect(markup).toContain("Nov 2025");
    expect(markup).toContain("Community/anecdotal signal");
    expect(markup).not.toContain("relevantExcerpts");
    expect(markup).not.toContain("\"text\"");
  });

  it("falls back gracefully when source metadata is sparse", () => {
    const sources = buildCompactResearchSources({
      summary: packet.summary,
      extractedSources: [
        {
          evidenceType: "extracted_page",
          sourceType: "unknown",
          contribution: "Evidence extracted from this page.",
          compactNote: "Evidence extracted from this page.",
          relevantExcerpts: [],
          keySignals: []
        }
      ],
      searchCandidates: [],
      failures: []
    });

    expect(sources[0]?.title).toBe("Untitled source");
    expect(sources[0]?.domain).toBe("unknown");
    expect(sources[0]?.note).toBe("Evidence extracted from this page.");
  });

  it("renders a compact pipeline summary and collapsible detail sections by default", () => {
    const markup = renderToStaticMarkup(
      <ResearchDebugPanel
        copyState="idle"
        data={debugData}
        diagnostics={debugData.diagnostics}
        onCopyDiagnostics={() => undefined}
      />
    );

    expect(markup).toContain("Pipeline");
    expect(markup).toContain("Status");
    expect(markup).toContain("Intent");
    expect(markup).toContain("browser_research");
    expect(markup).toContain("Searches");
    expect(markup).toContain("Warnings");
    expect(markup).toContain("Source mix is vendor-heavy.");
    expect(markup).not.toContain("<textarea");
    expect(markup).not.toContain("<details open");
    expect(markup).toContain("Raw details");
    expect(markup).toContain("Plan JSON, packet JSON, and diagnostics");
  });

  it("builds readable compact warnings and token labels", () => {
    const snapshot = buildResearchDebugSnapshot(debugData);

    expect(snapshot.status).toBe("partial");
    expect(snapshot.intent).toBe("browser_research");
    expect(snapshot.inputTokensLabel).toContain("~5.3k");
    expect(snapshot.outputTokensLabel).toContain("~1.1k");
    expect(snapshot.warnings).toContain("Source mix is vendor-heavy.");
    expect(snapshot.warnings).toContain("1 selected page failed extraction.");
    expect(snapshot.warnings).toContain("2 sources lacked dates.");
    expect(snapshot.warnings).toContain("Large evidence payload compacted from 8.2k chars to 2.4k chars.");
  });

  it("strips the markdown evidence section when the UI renders a compact source list", () => {
    const markdown = [
      "# Direct answer",
      "The short answer is yes.",
      "## Evidence used",
      "- n8n blog",
      "- Reddit thread",
      "## Confidence / caveats",
      "Some caveats."
    ].join("\n");

    expect(stripEvidenceSection(markdown)).toContain("# Direct answer");
    expect(stripEvidenceSection(markdown)).toContain("## Confidence / caveats");
    expect(stripEvidenceSection(markdown)).not.toContain("n8n blog");
    expect(stripEvidenceSection(markdown)).not.toContain("Reddit thread");
  });
});
