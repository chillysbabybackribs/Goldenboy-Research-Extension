import { describe, expect, it } from "vitest";
import type { BrowserToolEvidence } from "../browserTools";
import { buildSynthesisEvidencePacket } from "./synthesisEvidence";

describe("synthesis evidence packet", () => {
  it("compacts raw extracted text into relevant excerpts and key signals", () => {
    const rawText = [
      "Cookie preferences and newsletter signup text should not dominate.",
      "n8n AI automation workflows can be self-hosted and compared with Zapier and Make for complex agent workflows.",
      "Another relevant n8n sentence says workflow automation cost and integration tradeoffs matter."
    ].join(" ");
    const packet = buildSynthesisEvidencePacket(
      [
        {
          callId: "extract-1",
          toolName: "browser_extract_page",
          ok: true,
          summary: "Extracted page.",
          title: "n8n alternatives",
          url: "https://gumloop.com/blog/n8n-alternatives",
          text: rawText,
          textChars: rawText.length
        }
      ],
      "is n8n worth using for AI automations"
    );

    expect(packet.extractedSources).toHaveLength(1);
    expect(packet.extractedSources[0]?.relevantExcerpts.join(" ")).toContain("n8n AI automation workflows");
    expect(packet.extractedSources[0]?.keySignals.join(" ")).toContain("Independent comparison signal");
    expect(JSON.stringify(packet)).not.toContain("Cookie preferences and newsletter signup text should not dominate.");
  });

  it("prefers matched sections over broad flattened page text", () => {
    const rawText = [
      "Raw intro about unrelated navigation and footer content.",
      "This broad text mentions structured outputs only in passing.",
      "Cookie preferences and newsletter signup text should not dominate."
    ].join(" ");
    const packet = buildSynthesisEvidencePacket(
      [
        {
          callId: "extract-1",
          toolName: "browser_extract_page",
          ok: true,
          summary: "Extracted page.",
          title: "Structured output docs",
          url: "https://docs.example.com/structured-outputs",
          text: rawText,
          textChars: rawText.length,
          matchedSections: [
            {
              heading: "Schema limits",
              matchedTerms: ["structured outputs", "schema limits"],
              text: "Structured outputs support strict schemas, but documented schema limits still apply.",
              textChars: 80
            }
          ],
          fallbackUsed: false
        }
      ],
      "structured outputs schema limits"
    );

    expect(packet.extractedSources[0]?.relevantExcerpts[0]).toContain("Schema limits");
    expect(packet.extractedSources[0]?.relevantExcerpts[0]).toContain("documented schema limits");
    expect(JSON.stringify(packet)).not.toContain("Cookie preferences and newsletter signup text should not dominate.");
  });

  it("preserves metadata date, source classification, and confidence in compact sources", () => {
    const packet = buildSynthesisEvidencePacket(
      [
        {
          callId: "extract-1",
          toolName: "browser_extract_page",
          ok: true,
          summary: "Extracted page.",
          title: "Example vs Competitor",
          url: "https://vendor.example/alternatives/competitor",
          text: "The page compares products and lists tradeoffs.",
          textChars: 900,
          metadata: {
            canonicalUrl: "https://vendor.example/alternatives/competitor",
            publishedDate: "2026-04-10",
            modifiedDate: "2026-04-12",
            author: "Vendor Team",
            siteName: "Vendor"
          },
          sourceClassification: {
            sourceType: "vendor_comparison",
            confidence: "high",
            reason: "Comparison language in title and URL."
          },
          contentType: "article",
          extractionConfidence: "high",
          matchedSections: [
            {
              heading: "Tradeoffs",
              matchedTerms: ["tradeoffs"],
              text: "The comparison page claims the competitor has workflow tradeoffs.",
              textChars: 67
            }
          ]
        }
      ],
      "compare workflow tradeoffs"
    );

    const source = packet.extractedSources[0];
    expect(source?.sourceType).toBe("vendor comparison");
    expect(source?.publishedDate).toBe("2026-04-10");
    expect(source?.modifiedDate).toBe("2026-04-12");
    expect(source?.sourceClassification?.sourceType).toBe("vendor_comparison");
    expect(source?.extractionConfidence).toBe("high");
    expect(source?.contribution).toMatch(/Vendor-authored claims/i);
    expect(source?.keySignals[0]).toContain("Vendor perspective");
    expect(source?.compactNote).toContain("Vendor perspective");
    expect(source?.caveats).toContain("Vendor perspective; claims should be treated as self-interested unless corroborated.");
    expect(JSON.stringify(packet)).not.toContain("\"text\":");
  });

  it("limits search candidates and labels them as discovery context only", () => {
    const searchResults = Array.from({ length: 20 }, (_, index) => ({
      title: `Candidate ${index + 1}`,
      url: `https://example${index + 1}.com/article`,
      snippet: `Snippet ${index + 1}`,
      rank: index + 1
    }));
    const packet = buildSynthesisEvidencePacket(
      [
        {
          callId: "search-1",
          toolName: "browser_search",
          ok: true,
          summary: "Collected candidates.",
          searchResults
        }
      ],
      "n8n alternatives"
    );

    expect(packet.summary.evidenceStatus).toBe("candidates_only");
    expect(packet.searchCandidates?.length).toBeLessThanOrEqual(8);
    expect(packet.searchCandidates?.every((candidate) => candidate.evidenceType === "search_candidate_only")).toBe(true);
  });

  it("summarizes failed extraction evidence compactly without page text", () => {
    const packet = buildSynthesisEvidencePacket(
      [
        {
          callId: "extract-1",
          toolName: "browser_extract_page",
          ok: false,
          summary: "Browser tool failed during extract stage.",
          selectedUrl: "https://example.com/article",
          stage: "extract",
          error: "No page text was returned from the target tab because executeScript returned no result."
        }
      ],
      "n8n"
    );

    expect(packet.summary.evidenceStatus).toBe("failed");
    expect(packet.failures).toHaveLength(1);
    expect(JSON.stringify(packet)).not.toContain("\"text\"");
  });

  it("computes sufficient when multiple useful extracted sources exist", () => {
    const evidence: BrowserToolEvidence[] = [1, 2].map((index) => ({
      callId: `extract-${index}`,
      toolName: "browser_extract_page",
      ok: true,
      summary: "Extracted page.",
      title: `Source ${index}`,
      url: `https://example.com/source-${index}`,
      text: [
        "n8n AI automation workflows are discussed against Zapier and Make.",
        "The source compares self-hosting, cost, integrations, and agent workflow tradeoffs.",
        "Teams choose alternatives when they want more AI-native workflows."
      ].join(" "),
      textChars: 210
    }));
    const packet = buildSynthesisEvidencePacket(evidence, "n8n AI automation alternatives");

    expect(packet.summary.evidenceStatus).toBe("sufficient");
    expect(packet.summary.extractedSourceCount).toBe(2);
  });

  it("labels pass and evidence types for extracted, snippet-only, and failed evidence", () => {
    const packet = buildSynthesisEvidencePacket(
      [
        {
          callId: "search-1",
          toolName: "browser_search",
          ok: true,
          summary: "Collected candidates.",
          researchPass: "first",
          searchQuery: "initial query",
          searchResults: [
            {
              title: "Candidate",
              url: "https://candidate.example/source",
              snippet: "Discovery snippet.",
              rank: 1
            }
          ]
        },
        {
          callId: "extract-1",
          toolName: "browser_extract_page",
          ok: true,
          summary: "Extracted page.",
          researchPass: "second",
          originSearchQuery: "gap query",
          title: "Extracted",
          url: "https://candidate.example/source",
          text: "The extracted source covers the requested subject with enough supporting detail.",
          textChars: 76
        },
        {
          callId: "extract-2",
          toolName: "browser_extract_page",
          ok: false,
          summary: "Page extraction produced thin or unready evidence.",
          researchPass: "second",
          selectedUrl: "https://failed.example/source",
          stage: "extract",
          reason: "Timed out waiting for visible text."
        }
      ],
      "requested subject"
    );

    expect(packet.extractedSources[0]?.evidenceType).toBe("extracted_page");
    expect(packet.extractedSources[0]?.researchPass).toBe("second");
    expect(packet.searchCandidates?.[0]?.evidenceType).toBe("search_candidate_only");
    expect(packet.failures?.[0]?.evidenceType).toBe("failed_extraction");
  });

  it("suppresses failed extraction records for URLs that later extracted successfully", () => {
    const packet = buildSynthesisEvidencePacket(
      [
        {
          callId: "extract-fail",
          toolName: "browser_extract_page",
          ok: false,
          summary: "Page extraction produced thin or unready evidence.",
          selectedUrl: "https://example.com/source",
          stage: "extract",
          reason: "Timed out waiting for visible text."
        },
        {
          callId: "extract-ok",
          toolName: "browser_extract_page",
          ok: true,
          summary: "Extracted page.",
          url: "https://www.example.com/source/",
          text: "The source later extracted useful evidence for the requested subject.",
          textChars: 66
        }
      ],
      "requested subject"
    );

    expect(packet.failures).toBeUndefined();
    expect(packet.summary.failedExtractionCount).toBe(0);
  });

  it("labels community claims as practitioner signal with anecdotal caveats", () => {
    const packet = buildSynthesisEvidencePacket(
      [
        {
          callId: "extract-1",
          toolName: "browser_extract_page",
          ok: true,
          summary: "Extracted page.",
          title: "What creators actually use right now",
          url: "https://reddit.com/r/creators/comments/example",
          text: "Creators say they automate editing and captions, but still choose hooks and topics manually.",
          textChars: 92,
          sourceClassification: {
            sourceType: "community_discussion",
            confidence: "high",
            reason: "Forum domain."
          }
        }
      ],
      "what are people using right now for creator growth"
    );

    expect(packet.extractedSources[0]?.sourceType).toBe("community discussion");
    expect(packet.extractedSources[0]?.keySignals[0]).toContain("Practitioner signal");
    expect(packet.extractedSources[0]?.contribution).toMatch(/Practitioner anecdotes/i);
    expect(packet.extractedSources[0]?.caveats).toContain("Anecdotal practitioner signal; not verified as a universal fact.");
  });

  it("prefers runtime-selected search candidates in candidates-only packets", () => {
    const packet = buildSynthesisEvidencePacket(
      [
        {
          callId: "search-1",
          toolName: "browser_search",
          ok: true,
          summary: "Collected candidates.",
          searchQuery: "creator automation tools",
          searchResults: [
            {
              title: "Vendor automation guide",
              url: "https://vendor.example/creator-automation-guide",
              snippet: "Vendor overview of creator automation.",
              rank: 4,
              selectionScore: 91,
              selectionRank: 1,
              selectedForExtraction: true,
              sourceClassification: {
                sourceType: "vendor_blog",
                confidence: "medium",
                reason: "Vendor-authored guide."
              }
            },
            {
              title: "Creator workflow Reddit thread",
              url: "https://reddit.com/r/creators/comments/workflow-stack",
              snippet: "Practitioners discuss what they use.",
              rank: 1,
              sourceClassification: {
                sourceType: "community_discussion",
                confidence: "high",
                reason: "Community discussion domain."
              }
            }
          ]
        }
      ],
      "what are people using right now for creator automation"
    );

    expect(packet.summary.evidenceStatus).toBe("candidates_only");
    expect(packet.searchCandidates?.[0]?.url).toBe("https://vendor.example/creator-automation-guide");
  });
});
