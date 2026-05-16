import { describe, expect, it } from "vitest";
import { classifySourceCandidate } from "./sourceClassification";

describe("source candidate classification", () => {
  it("classifies clear documentation pages as official docs", () => {
    const classification = classifySourceCandidate({
      title: "API Reference",
      url: "https://docs.example.com/api-reference/messages",
      sourceFamily: "official_provider_docs",
      contentType: "docs"
    });

    expect(classification.sourceType).toBe("official_docs");
    expect(classification.confidence).toBe("high");
  });

  it("classifies clear product pages as official product", () => {
    const classification = classifySourceCandidate({
      title: "Example Platform Pricing",
      url: "https://example.com/pricing",
      sourceFamily: "official_pricing",
      contentType: "marketing"
    });

    expect(classification.sourceType).toBe("official_product");
    expect(classification.confidence).toBe("high");
  });

  it("classifies vendor comparison pages conservatively", () => {
    const classification = classifySourceCandidate({
      title: "Example vs Competitor: best alternatives",
      url: "https://vendor.example/alternatives/competitor",
      snippet: "Compare features, pricing, and alternatives.",
      sourceFamily: "ai_infrastructure",
      contentType: "marketing"
    });

    expect(classification.sourceType).toBe("vendor_comparison");
    expect(classification.reason).toMatch(/comparison/i);
  });

  it("does not mistake vendor best-tools articles for documentation", () => {
    const classification = classifySourceCandidate({
      title: "Best automation tools for growing a channel",
      url: "https://vendor.example/blog/best-automation-tools",
      snippet: "A vendor guide comparing leading automation platforms.",
      sourceFamily: "ai_infrastructure",
      contentType: "marketing",
      metadata: {
        ogType: "article"
      }
    });

    expect(classification.sourceType).toBe("vendor_blog");
    expect(classification.sourceType).not.toBe("documentation");
    expect(classification.sourceType).not.toBe("official_docs");
  });

  it("classifies non-official docs/help pages as documentation", () => {
    const classification = classifySourceCandidate({
      title: "Help Center: Video automation setup",
      url: "https://support.example.org/help/video-automation-setup",
      snippet: "Knowledge base article for configuring product behavior."
    });

    expect(classification.sourceType).toBe("documentation");
    expect(classification.confidence).toBe("medium");
  });

  it("classifies community and GitHub sources", () => {
    expect(
      classifySourceCandidate({
        title: "Which workflow tool is worth it?",
        url: "https://reddit.com/r/n8n/comments/example"
      }).sourceType
    ).toBe("community_discussion");

    expect(
      classifySourceCandidate({
        title: "SDK issue",
        url: "https://github.com/example/sdk/issues/123"
      }).sourceType
    ).toBe("github");
  });

  it("classifies review pages separately from marketplace review domains", () => {
    expect(
      classifySourceCandidate({
        title: "Hands-on review of creator workflow tooling",
        url: "https://indie-analyst.example/reviews/creator-workflow-stack",
        snippet: "Tested pros and cons after using the stack for a month."
      }).sourceType
    ).toBe("independent_review");

    expect(
      classifySourceCandidate({
        title: "Tool listing with user ratings",
        url: "https://www.g2.com/products/example/reviews"
      }).sourceType
    ).toBe("marketplace_review");
  });

  it("returns unknown with low confidence for unclear article sources", () => {
    const classification = classifySourceCandidate({
      title: "A page",
      url: "https://example.com/article"
    });

    expect(classification.sourceType).toBe("unknown");
    expect(classification.confidence).toBe("low");
  });
});
