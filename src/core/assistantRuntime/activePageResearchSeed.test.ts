import { describe, expect, it } from "vitest";
import { buildActivePageResearchSeed } from "./activePageResearchSeed";

describe("active page research seed", () => {
  it("derives concise supplemental queries from active page context", () => {
    const seed = buildActivePageResearchSeed("is this a good deal?", {
      page: {
        title: "Acme UltraBook 14 - $799",
        url: "https://shop.example.com/item",
        domain: "shop.example.com",
        metadata: {
          description: "Acme UltraBook 14 laptop with 16GB RAM."
        },
        structure: {
          title: "Acme UltraBook 14 - $799",
          url: "https://shop.example.com/item",
          finalUrl: "https://shop.example.com/item",
          readyState: "complete",
          textChars: 900,
          headings: [{ level: 1, text: "Acme UltraBook 14" }],
          sectionCandidates: [],
          links: [],
          detectedBlockers: [],
          contentType: "marketing",
          extractionConfidence: "high"
        }
      },
      relevantSections: [
        {
          heading: "Price",
          matchedTerms: ["price"],
          text: "Sale price $799 with 16GB RAM and 512GB storage.",
          textChars: 51
        }
      ],
      keySignals: ["Acme UltraBook 14: Sale price $799."],
      caveats: [],
      evidenceStatus: "sufficient"
    });

    expect(seed.seedTerms.join(" ")).toContain("Acme UltraBook 14");
    expect(seed.seedTerms.join(" ")).toContain("$799");
    expect(seed.queries.length).toBeGreaterThan(0);
    expect(seed.queries[0]).toMatch(/price comparison|current alternatives/i);
    expect(seed.queries.every((query) => query.length <= 140)).toBe(true);
  });

  it("falls back to title and domain when page evidence is thin", () => {
    const seed = buildActivePageResearchSeed("is this legit?", {
      page: {
        title: "Example checkout",
        url: "https://unknown-shop.example/checkout",
        domain: "unknown-shop.example"
      },
      relevantSections: [],
      keySignals: [],
      caveats: ["Only sparse page evidence was available."],
      evidenceStatus: "thin"
    });

    expect(seed.queries.join(" ")).toContain("Example checkout");
    expect(seed.queries.join(" ")).toContain("unknown-shop.example");
    expect(seed.queries.join(" ")).toMatch(/reviews legitimacy trust|review complaints/i);
  });

  it("prioritizes a selected visual target over broad page title terms", () => {
    const seed = buildActivePageResearchSeed("is this pricing good?", {
      page: {
        title: "Google Shopping laptop results",
        url: "https://google.com/search?q=laptop",
        domain: "google.com"
      },
      selectedTarget: {
        kind: "product",
        price: "$197.00",
        title: "Lenovo IdeaPad Slim 3 Chromebook",
        text: "Lenovo IdeaPad Slim 3 Chromebook $197.00 4GB RAM 64GB storage"
      },
      relevantSections: [],
      keySignals: [],
      caveats: [],
      evidenceStatus: "sufficient"
    });

    expect(seed.seedTerms.slice(0, 4).join(" ")).toContain("Lenovo IdeaPad Slim 3 Chromebook");
    expect(seed.queries[0]).toContain("Lenovo IdeaPad Slim 3 Chromebook");
    expect(seed.queries[0]).toContain("$197.00");
  });
});
