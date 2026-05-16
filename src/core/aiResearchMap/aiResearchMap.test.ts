import { describe, expect, it } from "vitest";
import {
  getAllResearchProcesses,
  getAllSourceFamilies,
  getResearchProcess,
  sourceFamilies,
  suggestProcessesForQuestion
} from "./index";

function collectStrings(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }

  if (Array.isArray(value)) {
    return value.flatMap(collectStrings);
  }

  if (value && typeof value === "object") {
    return Object.values(value).flatMap(collectStrings);
  }

  return [];
}

function processIdsFor(question: string): string[] {
  return suggestProcessesForQuestion(question).map((process) => process.id);
}

describe("ai research source families", () => {
  it("defines every source family with the required advisory fields", () => {
    for (const sourceFamily of getAllSourceFamilies()) {
      expect(sourceFamily.id).toBeTruthy();
      expect(sourceFamily.label).toBeTruthy();
      expect(sourceFamily.description).toBeTruthy();
      expect(sourceFamily.trustType).toBeTruthy();
      expect(sourceFamily.freshnessNeed).toBeTruthy();
      expect(sourceFamily.usefulFor.length).toBeGreaterThan(0);
      expect(sourceFamily.notGoodFor.length).toBeGreaterThan(0);
      expect(sourceFamily.caveats.length).toBeGreaterThan(0);
      expect(sourceFamily.exampleDomains.length).toBeGreaterThan(0);
      expect(sourceFamily.queryHints.length).toBeGreaterThan(0);
    }
  });

  it("includes the required source families", () => {
    expect(sourceFamilies.map((sourceFamily) => sourceFamily.id)).toEqual(
      expect.arrayContaining([
        "official_provider_docs",
        "official_pricing",
        "release_notes",
        "model_cards",
        "independent_benchmarks",
        "agent_benchmarks",
        "research_papers",
        "github_repos",
        "github_issues_discussions",
        "browser_platform_docs",
        "open_source_model_hubs",
        "ai_infrastructure",
        "technical_blogs",
        "community_discussion",
        "industry_news"
      ])
    );
  });
});

describe("ai research processes", () => {
  it("defines every research process with the required evidence and guardrail fields", () => {
    for (const process of getAllResearchProcesses()) {
      expect(process.requiredEvidence.length).toBeGreaterThan(0);
      expect(process.helpfulEvidence.length).toBeGreaterThan(0);
      expect(process.suggestedSourceFamilies.length).toBeGreaterThan(0);
      expect(process.commonFailureModes.length).toBeGreaterThan(0);
      expect(process.completionSignals.length).toBeGreaterThan(0);
      expect(process.avoidClaimingWithoutEvidence.length).toBeGreaterThan(0);
    }
  });

  it("only references source family IDs that exist", () => {
    const sourceFamilyIds = new Set(getAllSourceFamilies().map((sourceFamily) => sourceFamily.id));

    for (const process of getAllResearchProcesses()) {
      for (const suggestedSourceFamily of process.suggestedSourceFamilies) {
        expect(sourceFamilyIds.has(suggestedSourceFamily)).toBe(true);
      }
    }
  });

  it("requires official and current pricing evidence for pricing and billing", () => {
    const process = getResearchProcess("pricing_and_billing");

    expect(process?.requiredEvidence.join(" ")).toMatch(/official current pricing source/i);
    expect(process?.requiredEvidence.join(" ")).toMatch(/retrieved date/i);
  });

  it("uses browser platform docs for browser AI capability research", () => {
    const process = getResearchProcess("browser_ai_capability");

    expect(process?.suggestedSourceFamilies).toContain("browser_platform_docs");
    expect(process?.requiredEvidence.join(" ")).toMatch(/Chrome developer docs/i);
  });

  it("requires multiple evidence types for model comparison", () => {
    const process = getResearchProcess("model_comparison");

    expect(process?.suggestedSourceFamilies).toEqual(
      expect.arrayContaining(["official_provider_docs", "official_pricing", "independent_benchmarks"])
    );
    expect(process?.requiredEvidence.join(" ")).toMatch(/task fit/i);
    expect(process?.requiredEvidence.join(" ")).toMatch(/pricing|cost/i);
    expect(process?.requiredEvidence.join(" ")).toMatch(/speed|latency|output-speed/i);
    expect(process?.requiredEvidence.join(" ")).toMatch(/benchmark|field evidence/i);
  });

  it("requires tool landscape and feedback-loop evidence for field intelligence", () => {
    const process = getResearchProcess("field_intelligence");

    expect(process?.requiredEvidence.join(" ")).toMatch(/representative tools or products/i);
    expect(process?.requiredEvidence.join(" ")).toMatch(/workflow stages/i);
    expect(process?.requiredEvidence.join(" ")).toMatch(/signals or feedback loops/i);
    expect(process?.helpfulEvidence.join(" ")).toMatch(/independent or marketplace review/i);
  });
});

describe("ai research map guardrails", () => {
  const mapText = collectStrings({
    sourceFamilies: getAllSourceFamilies(),
    researchProcesses: getAllResearchProcesses()
  }).join("\n");

  it("does not encode model rankings", () => {
    expect(mapText).not.toMatch(/\b(best model is|top model is|winner is|ranked #?1|number one model)\b/i);
  });

  it("does not encode provider preference rankings", () => {
    expect(mapText).not.toMatch(
      /\b(prefer OpenAI|prefer Anthropic|prefer Google|OpenAI first|Anthropic first|Google first|mandatory source priority)\b/i
    );
  });

  it("does not contain final answer text or answer synthesis prompts", () => {
    expect(mapText).not.toMatch(
      /\b(final answer|answer should say|respond with|recommended choice is|therefore use|you should choose)\b/i
    );
  });
});

describe("suggestProcessesForQuestion", () => {
  it("suggests pricing and billing for pricing, cost, billing, and cache questions", () => {
    expect(processIdsFor("How much does cached input cost for this model?")).toContain("pricing_and_billing");
    expect(processIdsFor("Explain billing and token costs")).toContain("pricing_and_billing");
  });

  it("suggests browser AI capability for Chrome, Gemini Nano, and browser AI questions", () => {
    expect(processIdsFor("Can a Chrome extension use Gemini Nano through built-in AI?")).toContain(
      "browser_ai_capability"
    );
    expect(processIdsFor("What is the browser AI Prompt API availability?")).toContain("browser_ai_capability");
  });

  it("suggests model comparison for best, compare, and which model questions", () => {
    expect(processIdsFor("Which model should I use for tool calling?")).toContain("model_comparison");
    expect(processIdsFor("Compare fastest and cheapest models for extraction")).toContain("model_comparison");
  });

  it("suggests implementation debugging for error, debugging, and failing questions", () => {
    expect(processIdsFor("The SDK call is failing with an error")).toContain("implementation_debugging");
    expect(processIdsFor("Help debug a broken structured output example")).toContain("implementation_debugging");
  });

  it("suggests field intelligence for current-usage and sentiment prompts", () => {
    expect(processIdsFor("What are people using right now to automate short-form video editing?")).toContain(
      "field_intelligence"
    );
    expect(processIdsFor("Is this tool still worth using or are people moving to something else?")).toContain(
      "field_intelligence"
    );
    expect(processIdsFor("What is working right now for creator growth workflows?")).toContain("field_intelligence");
  });

  it("returns no processes for an empty question", () => {
    expect(suggestProcessesForQuestion("   ")).toEqual([]);
  });
});
