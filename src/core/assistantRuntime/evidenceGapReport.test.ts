import { describe, expect, it } from "vitest";
import type { BrowserToolEvidence } from "../browserTools";
import {
  buildEvidenceGapReport,
  buildSecondPassBrowserToolPlan,
  calibrateVisibleBrowserResearchGapReport,
  mergeBrowserEvidence
} from "./evidenceGapReport";
import { buildSynthesisEvidencePacket } from "./synthesisEvidence";

describe("evidence gap report", () => {
  it("treats candidate-only search results as discovery context and derives follow-up queries from gaps", () => {
    const evidence: BrowserToolEvidence[] = [
      {
        callId: "search-1",
        toolName: "browser_search",
        ok: true,
        summary: "Collected candidates.",
        searchQuery: "model comparison pricing",
        searchResults: [
          {
            title: "Model comparison",
            url: "https://example.com/models",
            snippet: "Snippet mentions price and quality.",
            rank: 1
          }
        ]
      }
    ];

    const report = buildEvidenceGapReport(evidence, "Compare the fastest and cheapest models for document extraction");

    expect(report.evidenceStatus).toBe("candidates_only");
    expect(report.shouldRunSecondPass).toBe(true);
    expect(report.missingEvidence.length).toBeGreaterThan(0);
    expect(report.suggestedNextQueries.length).toBeGreaterThan(0);
    expect(report.suggestedNextQueries).not.toContain("model comparison pricing");
  });

  it("does not trigger a second pass when extracted evidence is sufficient and no concrete gap is found", () => {
    const evidence: BrowserToolEvidence[] = [1, 2].map((index) => ({
      callId: `extract-${index}`,
      toolName: "browser_extract_page",
      ok: true,
      summary: "Extracted page.",
      title: `Source ${index}`,
      url: `https://example${index}.com/banana-bread`,
      text: [
        "Banana bread texture depends on ripe fruit, measured flour, and baking time.",
        "The source compares a dense crumb, a tender crumb, and moisture tradeoffs.",
        "It explains how mixing affects structure and final texture.",
        "This repeated evidence paragraph provides enough extracted source substance for synthesis.",
        "The final note covers texture again without introducing a new evidence gap."
      ].join(" "),
      textChars: 1300
    }));

    const report = buildEvidenceGapReport(evidence, "banana bread texture");

    expect(report.evidenceStatus).toBe("sufficient");
    expect(report.shouldRunSecondPass).toBe(false);
    expect(report.suggestedNextQueries).toEqual([]);
  });

  it("marks extracted but incomplete process evidence as partial and suggests targeted search", () => {
    const evidence: BrowserToolEvidence[] = [
      {
        callId: "extract-1",
        toolName: "browser_extract_page",
        ok: true,
        summary: "Extracted page.",
        title: "Pricing",
        url: "https://provider.example/pricing",
        sourceFamily: "official_pricing",
        text: "The pricing page lists input token cost and output token cost in USD per million tokens.",
        textChars: 86
      }
    ];

    const report = buildEvidenceGapReport(evidence, "How much does cached input cost for this model?");

    expect(report.evidenceStatus).toBe("partial");
    expect(report.shouldRunSecondPass).toBe(true);
    expect(report.missingEvidence).toEqual(expect.arrayContaining(["retrieved date"]));
    expect(report.suggestedNextQueries[0]).toContain("cached");
  });

  it("identifies retryable failed extraction URLs and builds a bounded second-pass plan", () => {
    const evidence: BrowserToolEvidence[] = [
      {
        callId: "search-open-1",
        toolName: "browser_open_tab",
        ok: true,
        summary: "Opened.",
        stage: "open",
        selectedUrl: "https://example.com/source",
        finalUrl: "https://example.com/source"
      },
      {
        callId: "search-extract-1",
        toolName: "browser_extract_page",
        ok: false,
        summary: "Page extraction produced thin or unready evidence.",
        stage: "extract",
        selectedUrl: "https://example.com/source",
        reason: "Timed out after 12000ms with only 90 visible characters; wanted at least 400."
      }
    ];

    const report = buildEvidenceGapReport(evidence, "Compare API capability limitations");
    const plan = buildSecondPassBrowserToolPlan(report);

    expect(report.failedExtractions[0]?.retryable).toBe(true);
    expect(report.suggestedExtractionTargets[0]?.url).toBe("https://example.com/source");
    expect(plan.calls.map((call) => call.name)).toEqual(
      expect.arrayContaining(["browser_open_tab", "browser_extract_page"])
    );
    expect(plan.calls.some((call) => call.name === "browser_wait_for_page_ready")).toBe(false);
    const openCall = plan.calls.find((call) => call.name === "browser_open_tab");
    expect(openCall?.input).toMatchObject({
      url: "https://example.com/source",
      active: true
    });
    const extractCall = plan.calls.find((call) => call.name === "browser_extract_page");
    expect(extractCall?.input).toMatchObject({
      tabId: 0,
      maxChars: 9000,
      targetTerms: expect.any(Array),
      readiness: {
        timeoutMs: 15000,
        minTextChars: 120,
        stableMs: 500
      }
    });
  });

  it("merges second-pass evidence while suppressing duplicate successful extractions in the compact packet", () => {
    const firstPass: BrowserToolEvidence[] = [
      {
        callId: "first-extract",
        toolName: "browser_extract_page",
        ok: true,
        summary: "Extracted page.",
        url: "https://example.com/source",
        text: "First extracted evidence about the requested subject with enough detail.",
        textChars: 70
      }
    ];
    const secondPass: BrowserToolEvidence[] = [
      {
        callId: "second-extract",
        toolName: "browser_extract_page",
        ok: true,
        summary: "Extracted page.",
        url: "https://www.example.com/source/",
        text: "Duplicate second pass evidence.",
        textChars: 31
      }
    ];

    const merged = mergeBrowserEvidence(firstPass, secondPass);
    const packet = buildSynthesisEvidencePacket(merged, "requested subject");

    expect(merged).toHaveLength(1);
    expect(packet.extractedSources).toHaveLength(1);
  });

  it("suppresses exploratory second-pass searches for visible browser research after successful extraction", () => {
    const evidence: BrowserToolEvidence[] = [
      {
        callId: "extract-1",
        toolName: "browser_extract_page",
        ok: true,
        summary: "Extracted page.",
        title: "Pricing",
        url: "https://provider.example/pricing",
        sourceFamily: "official_pricing",
        text: "The pricing page lists input token cost and output token cost in USD per million tokens.",
        textChars: 86
      }
    ];

    const rawReport = buildEvidenceGapReport(evidence, "How much does cached input cost for this model?");
    const calibrated = calibrateVisibleBrowserResearchGapReport(rawReport, evidence, "How much does cached input cost for this model?");

    expect(rawReport.shouldRunSecondPass).toBe(true);
    expect(rawReport.suggestedNextQueries.length).toBeGreaterThan(0);
    expect(calibrated.shouldRunSecondPass).toBe(false);
    expect(calibrated.suggestedNextQueries).toEqual([]);
  });

  it("keeps retryable extraction retries for visible browser research", () => {
    const evidence: BrowserToolEvidence[] = [
      {
        callId: "search-open-1",
        toolName: "browser_open_tab",
        ok: true,
        summary: "Opened.",
        stage: "open",
        selectedUrl: "https://example.com/source",
        finalUrl: "https://example.com/source"
      },
      {
        callId: "search-extract-1",
        toolName: "browser_extract_page",
        ok: false,
        summary: "Page extraction produced thin or unready evidence.",
        stage: "extract",
        selectedUrl: "https://example.com/source",
        reason: "Timed out after 12000ms with only 90 visible characters; wanted at least 400."
      }
    ];

    const rawReport = buildEvidenceGapReport(evidence, "Compare API capability limitations");
    const calibrated = calibrateVisibleBrowserResearchGapReport(rawReport, evidence, "Compare API capability limitations");

    expect(calibrated.shouldRunSecondPass).toBe(true);
    expect(calibrated.suggestedExtractionTargets[0]?.url).toBe("https://example.com/source");
  });

  it("limits visible browser research follow-up searches to one query when no page extracted", () => {
    const evidence: BrowserToolEvidence[] = [
      {
        callId: "search-1",
        toolName: "browser_search",
        ok: true,
        summary: "Collected candidates.",
        searchQuery: "model comparison pricing",
        searchResults: [
          {
            title: "Model comparison",
            url: "https://example.com/models",
            snippet: "Snippet mentions price and quality.",
            rank: 1
          }
        ]
      }
    ];

    const rawReport = buildEvidenceGapReport(evidence, "Compare the fastest and cheapest models for document extraction");
    const calibrated = calibrateVisibleBrowserResearchGapReport(
      rawReport,
      evidence,
      "Compare the fastest and cheapest models for document extraction"
    );

    expect(calibrated.shouldRunSecondPass).toBe(true);
    expect(calibrated.suggestedNextQueries.length).toBe(1);
  });

  it("builds entity-anchored field-intelligence follow-up queries instead of generic gap text", () => {
    const evidence: BrowserToolEvidence[] = [
      {
        callId: "search-1",
        toolName: "browser_search",
        ok: true,
        summary: "Collected candidates.",
        searchQuery: "automate outbound personalization tools",
        searchResults: [
          {
            title: "Clay vs Apollo for outbound personalization",
            url: "https://community.example.com/clay-apollo-outbound",
            snippet: "Founder discussion comparing Clay, Apollo, and Instantly.",
            rank: 1
          },
          {
            title: "Instantly and Clay workflows for outbound research",
            url: "https://reviews.example.com/instantly-clay-outbound",
            snippet: "Review of Instantly, Clay, and Apollo workflows.",
            rank: 2
          }
        ]
      }
    ];

    const report = buildEvidenceGapReport(
      evidence,
      "what are people using right now to automate prospect research and outbound personalization for B2B sales, and what actually seems to work versus just generate spam?"
    );

    expect(report.suggestedNextQueries.length).toBeGreaterThan(0);
    expect(report.suggestedNextQueries[0]).toMatch(/automate prospect research outbound personalization b2b sales/i);
    expect(report.suggestedNextQueries[0]).toMatch(/discussion|reviews|complaints|metrics|workflow/i);
    expect(report.suggestedNextQueries[0]).not.toContain("evidence for");
  });

  it("keeps one structured field-intelligence follow-up visible when extracted evidence exists", () => {
    const evidence: BrowserToolEvidence[] = [
      {
        callId: "search-1",
        toolName: "browser_search",
        ok: true,
        summary: "Collected candidates.",
        searchQuery: "automate outbound personalization tools",
        searchResults: [
          {
            title: "Clay vs Apollo for outbound personalization",
            url: "https://community.example.com/clay-apollo-outbound",
            snippet: "Founder discussion comparing Clay and Apollo.",
            rank: 1
          },
          {
            title: "Instantly and Clay workflows for outbound research",
            url: "https://reviews.example.com/instantly-clay-outbound",
            snippet: "Review of Instantly and Clay workflows.",
            rank: 2
          }
        ]
      },
      {
        callId: "extract-1",
        toolName: "browser_extract_page",
        ok: true,
        summary: "Extracted page.",
        title: "Clay vs Apollo for outbound personalization",
        url: "https://community.example.com/clay-apollo-outbound",
        text: "Practitioners compared Clay, Apollo, and Instantly. Several said the tools help with research and sequencing but spam increases when personalization is thin.",
        textChars: 154
      }
    ];

    const rawReport = buildEvidenceGapReport(
      evidence,
      "what are people using right now to automate prospect research and outbound personalization for B2B sales, and what actually seems to work versus just generate spam?"
    );
    const calibrated = calibrateVisibleBrowserResearchGapReport(
      rawReport,
      evidence,
      "what are people using right now to automate prospect research and outbound personalization for B2B sales, and what actually seems to work versus just generate spam?"
    );

    expect(calibrated.shouldRunSecondPass).toBe(true);
    expect(calibrated.suggestedNextQueries).toHaveLength(1);
    expect(calibrated.suggestedNextQueries[0]).toMatch(/automate prospect research outbound personalization b2b sales/i);
    expect(calibrated.suggestedNextQueries[0]).toMatch(/discussion|reviews|complaints|metrics|workflow/i);
  });
});
