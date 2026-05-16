import { describe, expect, it } from "vitest";
import type { BrowserToolEvidence } from "../browserTools";
import { buildActivePageEvidencePacket } from "./activePageEvidence";

describe("active page evidence packet", () => {
  it("marks sparse extraction as thin", () => {
    const packet = buildActivePageEvidencePacket([
      {
        callId: "extract",
        toolName: "browser_extract_page",
        ok: false,
        summary: "Page extraction produced thin or unready evidence.",
        title: "Sparse pricing",
        url: "https://example.com/pricing",
        text: "Pricing",
        textChars: 7,
        pageStructure: {
          title: "Sparse pricing",
          url: "https://example.com/pricing",
          finalUrl: "https://example.com/pricing",
          readyState: "complete",
          textChars: 7,
          headings: [{ level: 1, text: "Pricing" }],
          sectionCandidates: [],
          links: [],
          detectedBlockers: [],
          contentType: "marketing",
          extractionConfidence: "low"
        },
        contentType: "marketing",
        extractionConfidence: "low",
        reason: "Extracted text remained below 400 characters."
      }
    ]);

    expect(packet.evidenceStatus).toBe("thin");
    expect(packet.page.domain).toBe("example.com");
    expect(packet.caveats).toEqual(expect.arrayContaining(["Only 7 visible characters were extracted."]));
    expect(packet.page).not.toHaveProperty("text");
  });

  it("labels metadata-only sparse pages as weak page-shell evidence", () => {
    const packet = buildActivePageEvidencePacket([
      {
        callId: "extract",
        toolName: "browser_extract_page",
        ok: false,
        summary: "Page extraction produced thin or unready evidence.",
        title: "Security Questionnaire Automation",
        url: "https://example.com/blog/security-questionnaire-automation",
        text: "Menu Blog Contact",
        textChars: 17,
        pageStructure: {
          title: "Security Questionnaire Automation",
          url: "https://example.com/blog/security-questionnaire-automation",
          finalUrl: "https://example.com/blog/security-questionnaire-automation",
          readyState: "complete",
          textChars: 17,
          headings: [
            { level: 1, text: "Solutions" },
            { level: 2, text: "SOC 2" },
            { level: 2, text: "HIPAA" }
          ],
          sectionCandidates: [
            {
              index: 0,
              heading: "Solutions",
              selectorHint: "nav",
              textChars: 300,
              preview: "Solutions SOC 2 HIPAA GDPR"
            }
          ],
          links: [],
          detectedBlockers: ["blank_or_sparse_text"],
          contentType: "blank",
          extractionConfidence: "low"
        },
        metadata: {
          title: "Security Questionnaire Automation",
          description: "Reduce security questionnaire response time by 80% using AI and workflow automation."
        },
        contentType: "blank",
        extractionConfidence: "low",
        reason: "Extracted text remained below 400 characters."
      }
    ]);

    expect(packet.evidenceStatus).toBe("failed");
    expect(packet.caveats).toEqual(
      expect.arrayContaining([
        "Only 17 visible characters were extracted.",
        "Only page shell metadata or navigation structure was available; the main page body was not reliably read."
      ])
    );
    expect(packet.keySignals).toEqual([
      "Metadata description only, not article body: Reduce security questionnaire response time by 80% using AI and workflow automation."
    ]);
  });

  it("marks failed extraction as failed", () => {
    const packet = buildActivePageEvidencePacket([
      {
        callId: "extract",
        toolName: "browser_extract_page",
        ok: false,
        summary: "Browser tool failed during extract stage.",
        stage: "extract",
        errorCode: "INJECTION_FAILED",
        error: "Cannot access this page."
      } satisfies BrowserToolEvidence
    ]);

    expect(packet.evidenceStatus).toBe("failed");
    expect(packet.caveats[0]).toContain("Cannot access this page");
  });

  it("marks useful extraction as sufficient", () => {
    const packet = buildActivePageEvidencePacket([
      {
        callId: "extract",
        toolName: "browser_extract_page",
        ok: true,
        summary: "Extracted page.",
        title: "Docs",
        url: "https://docs.example.com/reference",
        text: "x".repeat(900),
        textChars: 900,
        pageStructure: {
          title: "Docs",
          url: "https://docs.example.com/reference",
          finalUrl: "https://docs.example.com/reference",
          readyState: "complete",
          textChars: 900,
          headings: [{ level: 1, text: "API reference" }],
          sectionCandidates: [],
          links: [{ text: "Quickstart", url: "https://docs.example.com/quickstart" }],
          detectedBlockers: [],
          contentType: "docs",
          extractionConfidence: "high"
        },
        matchedSections: [
          {
            heading: "API reference",
            matchedTerms: ["api"],
            text: "Use this endpoint with a valid API key and include the required request fields.",
            textChars: 78
          }
        ],
        contentType: "docs",
        extractionConfidence: "high",
        metadata: {
          title: "Docs",
          description: "Reference documentation."
        }
      }
    ]);

    expect(packet.evidenceStatus).toBe("sufficient");
    expect(packet.page.contentType).toBe("docs");
    expect(packet.keySignals.length).toBeGreaterThan(0);
    expect(packet.relevantSections[0]?.heading).toBe("API reference");
  });
});
