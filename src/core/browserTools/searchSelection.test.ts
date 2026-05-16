import { describe, expect, it } from "vitest";
import { buildCompactResearchContext } from "../aiResearchMap";
import {
  normalizeSearchUrl,
  selectSearchResultCandidates
} from "./searchSelection";

const pricingContext = buildCompactResearchContext("How much does cached input cost for this model?");
describe("search result selection", () => {
  it("normalizes urls for dedupe and ranking", () => {
    expect(normalizeSearchUrl("HTTPS://www.OPENAI.com/api/pricing/")).toBe("https://openai.com/api/pricing");
    expect(normalizeSearchUrl("javascript:alert(1)")).toBeNull();
  });

  it("prefers official pricing families for pricing prompts", () => {
    const selected = selectSearchResultCandidates(
      [
        {
          title: "OpenAI pricing page",
          url: "https://openai.com/api/pricing",
          rank: 3
        },
        {
          title: "GitHub issue about pricing",
          url: "https://www.anthropic.com/pricing",
          rank: 1
        },
        {
          title: "Model card",
          url: "https://huggingface.co/docs",
          rank: 2
        }
      ],
      pricingContext,
      {
        maxCandidatesPerSourceFamily: 2,
        maxCandidatesTotal: 3
      }
    );

    const selectedUrls = selected.map((candidate) => candidate.url);
    expect(selectedUrls).toContain("https://openai.com/api/pricing");
    expect(selected.some((candidate) => candidate.sourceFamily === "official_pricing")).toBe(true);
    expect(selected).toHaveLength(2);
  });

  it("keeps community and field-intelligence sources when relevant", () => {
    const context = buildCompactResearchContext("What are people saying in communities and forums?");

    const selected = selectSearchResultCandidates(
      [
        {
          title: "Field report on n8n setup",
          url: "https://reddit.com/r/LocalLLaMA/n8n-workflow",
          rank: 2
        },
        {
          title: "Technical blog update",
          url: "https://simonwillison.net/2025/ai",
          rank: 1
        },
        {
          title: "Cloud provider docs",
          url: "https://huggingface.co/blog",
          rank: 3
        }
      ],
      context,
      {
        maxCandidatesPerSourceFamily: 1,
        maxCandidatesTotal: 4
      }
    );

    expect(selected.map((candidate) => candidate.sourceFamily)).toEqual(
      expect.arrayContaining(["community_discussion", "technical_blogs"])
    );
  });

  it("deduplicates duplicate URLs and duplicate domains", () => {
    const selected = selectSearchResultCandidates(
      [
        {
          title: "OpenAI pricing page",
          url: "https://openai.com/api/pricing",
          rank: 1
        },
        {
          title: "OpenAI pricing details",
          url: "https://openai.com/api/pricing/",
          rank: 2
        },
        {
          title: "OpenAI pricing overview",
          url: "https://openai.com/pricing",
          rank: 3
        },
        {
          title: "Anthropic pricing",
          url: "https://anthropic.com/pricing",
          rank: 4
        }
      ],
      pricingContext,
      {
        maxCandidatesPerSourceFamily: 5,
        maxCandidatesTotal: 5
      }
    );

    expect(selected).toHaveLength(2);
    expect(selected.map((candidate) => candidate.url)).toEqual(
      expect.arrayContaining(["https://openai.com/api/pricing", "https://anthropic.com/pricing"])
    );
  });

  it("mixes official, community, and technical families for field-practical prompts", () => {
    const mixContext: typeof pricingContext = {
      matchedProcesses: [],
      sourceFamilies: [
        {
          id: "official_provider_docs",
          label: "Official Provider Docs",
          trustType: "primary",
          freshnessNeed: "high",
          exampleDomains: ["platform.openai.com"],
          queryHints: ["official docs", "provider documentation"]
        },
        {
          id: "community_discussion",
          label: "Community Discussion",
          trustType: "community_signal",
          freshnessNeed: "medium",
          exampleDomains: ["reddit.com", "github.com"],
          queryHints: ["community", "discussion", "forum"]
        },
        {
          id: "technical_blogs",
          label: "Technical Blogs",
          trustType: "expert_analysis",
          freshnessNeed: "medium",
          exampleDomains: ["simonwillison.net", "blog.n8n.io"],
          queryHints: ["implementation notes", "technical breakdown"]
        }
      ]
    };

    const selected = selectSearchResultCandidates(
      [
        {
          title: "OpenAI official docs",
          url: "https://platform.openai.com/docs/api-reference",
          snippet: "official documentation",
          rank: 2
        },
        {
          title: "Platform community discussion",
          url: "https://www.reddit.com/r/OpenAI",
          snippet: "field reports",
          rank: 1
        },
        {
          title: "Technical commentary",
          url: "https://simonwillison.net/tags/n8n",
          snippet: "implementation notes and caveats",
          rank: 4
        },
        {
          title: "OpenAI product page",
          url: "https://platform.openai.com/docs/pricing",
          snippet: "getting started",
          rank: 3
        }
      ],
      mixContext,
      {
        maxCandidatesPerSourceFamily: 2,
        maxCandidatesTotal: 4
      }
    );

    const families = new Set(selected.map((candidate) => candidate.sourceFamily).filter(Boolean));
    expect(Array.from(families)).toEqual(
      expect.arrayContaining(["official_provider_docs", "community_discussion", "technical_blogs"])
    );
  });

  it("selects a mixed source set for field-intelligence prompts when candidates allow it", () => {
    const context = buildCompactResearchContext("What are people using right now for creator workflow automation?");

    const selected = selectSearchResultCandidates(
      [
        {
          title: "Reddit thread on creator workflow stack",
          url: "https://reddit.com/r/creators/comments/workflow-stack",
          snippet: "Practitioners discuss what they actually use.",
          rank: 1
        },
        {
          title: "Hands-on review of short-form workflow software",
          url: "https://indie-analyst.example/reviews/short-form-workflow",
          snippet: "Tested pros and cons after a month of use.",
          rank: 2
        },
        {
          title: "Best workflow tools for creators",
          url: "https://vendor.example/blog/best-workflow-tools",
          snippet: "A vendor guide to the best tools for creators.",
          rank: 3,
          sourceFamily: "ai_infrastructure",
          trustType: "implementation_reality",
          freshnessNeed: "high"
        },
        {
          title: "Technical breakdown of creator automation workflows",
          url: "https://engineering-notes.example/blog/creator-automation-breakdown",
          snippet: "Implementation notes on editing and publishing bottlenecks.",
          rank: 4
        },
        {
          title: "Official docs for workflow publishing automation",
          url: "https://docs.vendor.example/workflows/publishing",
          snippet: "Reference documentation for publishing flows.",
          rank: 5
        }
      ],
      context,
      {
        maxCandidatesPerSourceFamily: 2,
        maxCandidatesTotal: 5
      }
    );

    const sourceTypes = new Set(selected.map((candidate) => candidate.sourceClassification?.sourceType));
    expect(sourceTypes.size).toBeGreaterThanOrEqual(4);
    expect(Array.from(sourceTypes)).toEqual(
      expect.arrayContaining(["community_discussion", "independent_review", "vendor_blog", "technical_blog"])
    );
  });

  it("prevents vendor listicles from dominating when community and review sources exist", () => {
    const context = buildCompactResearchContext("What are people saying right now about workflow automation tools?");

    const selected = selectSearchResultCandidates(
      [
        {
          title: "Best creator workflow tools",
          url: "https://vendor-one.example/blog/best-creator-workflow-tools",
          snippet: "Vendor roundup of the best tools.",
          rank: 1,
          sourceFamily: "ai_infrastructure",
          trustType: "implementation_reality",
          freshnessNeed: "high"
        },
        {
          title: "Top workflow automation platforms",
          url: "https://vendor-two.example/blog/top-workflow-platforms",
          snippet: "Another vendor comparison article.",
          rank: 2,
          sourceFamily: "ai_infrastructure",
          trustType: "implementation_reality",
          freshnessNeed: "high"
        },
        {
          title: "Forum thread about what teams actually use",
          url: "https://forum.example.com/t/what-teams-actually-use/42",
          snippet: "Community discussion with current usage examples.",
          rank: 3
        },
        {
          title: "Hands-on review of creator automation stack",
          url: "https://indie-analyst.example/reviews/creator-automation-stack",
          snippet: "Tested pros and cons after real usage.",
          rank: 4
        },
        {
          title: "Technical analysis of automation bottlenecks",
          url: "https://engineering-notes.example/blog/automation-bottlenecks",
          snippet: "Implementation analysis and workflow tradeoffs.",
          rank: 5
        }
      ],
      context,
      {
        maxCandidatesPerSourceFamily: 3,
        maxCandidatesTotal: 4
      }
    );

    const vendorCount = selected.filter((candidate) =>
      ["vendor_blog", "vendor_comparison", "official_product", "official_docs", "documentation"].includes(
        candidate.sourceClassification?.sourceType ?? ""
      )
    ).length;

    expect(vendorCount).toBeLessThanOrEqual(2);
    expect(vendorCount).toBeLessThan(selected.length);
    expect(selected.map((candidate) => candidate.sourceClassification?.sourceType)).toEqual(
      expect.arrayContaining(["community_discussion", "independent_review", "technical_blog"])
    );
  });

  it("still allows official or vendor sources when they add useful context", () => {
    const context = buildCompactResearchContext("Is this automation tool still worth using or are people moving away from it?");

    const selected = selectSearchResultCandidates(
      [
        {
          title: "Forum thread about switching tools",
          url: "https://forum.example.com/t/switching-tools/77",
          snippet: "Practitioner discussion on why teams switch.",
          rank: 1
        },
        {
          title: "Independent review of workflow tooling",
          url: "https://indie-analyst.example/reviews/workflow-tooling",
          snippet: "Hands-on review after testing several tools.",
          rank: 2
        },
        {
          title: "Official docs for migration guides",
          url: "https://docs.vendor.example/migrations/overview",
          snippet: "Reference docs on migration paths.",
          rank: 3
        }
      ],
      context,
      {
        maxCandidatesPerSourceFamily: 2,
        maxCandidatesTotal: 3
      }
    );

    expect(selected.map((candidate) => candidate.sourceClassification?.sourceType)).toEqual(
      expect.arrayContaining(["community_discussion", "independent_review", "official_docs"])
    );
  });
});
