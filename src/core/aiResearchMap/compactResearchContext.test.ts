import { describe, expect, it } from "vitest";
import { buildCompactResearchContext } from "./index";

describe("buildCompactResearchContext", () => {
  it("matches pricing and billing for pricing and cache prompts", () => {
    const context = buildCompactResearchContext("How much does cached input cost for this model?");

    expect(context.matchedProcesses.map((process) => process.id)).toContain("pricing_and_billing");
  });

  it("matches browser AI capability for Chrome built-in AI prompts", () => {
    const context = buildCompactResearchContext("Can a Chrome extension use Gemini Nano through built-in AI?");

    expect(context.matchedProcesses.map((process) => process.id)).toContain("browser_ai_capability");
  });

  it("includes only source families referenced by matched processes and dedupes overlaps", () => {
    const context = buildCompactResearchContext("Compare tool calling APIs for the fastest and cheapest models.");
    const referencedSourceFamilies = new Set(
      context.matchedProcesses.flatMap((process) => process.suggestedSourceFamilies)
    );
    const includedSourceFamilies = context.sourceFamilies.map((sourceFamily) => sourceFamily.id);

    expect(includedSourceFamilies.length).toBe(new Set(includedSourceFamilies).size);
    expect(new Set(includedSourceFamilies)).toEqual(referencedSourceFamilies);
  });

  it("returns an empty minimal context when nothing matches", () => {
    const context = buildCompactResearchContext("   ");

    expect(context).toEqual({
      matchedProcesses: [],
      sourceFamilies: []
    });
  });

  it("omits heavy fields and trims representative source family details", () => {
    const context = buildCompactResearchContext("What is the browser AI Prompt API availability?");
    const firstProcess = context.matchedProcesses[0];
    const firstSourceFamily = context.sourceFamilies[0];

    expect(firstProcess).not.toHaveProperty("description");
    expect(firstProcess).not.toHaveProperty("helpfulEvidence");
    expect(firstProcess).not.toHaveProperty("commonFailureModes");
    expect(firstSourceFamily).not.toHaveProperty("usefulFor");
    expect(firstSourceFamily).not.toHaveProperty("notGoodFor");
    expect(firstSourceFamily).not.toHaveProperty("caveats");
    expect(firstSourceFamily).not.toHaveProperty("wowValue");
    expect(firstSourceFamily.exampleDomains.length).toBeLessThanOrEqual(3);
    expect(firstSourceFamily.queryHints.length).toBeLessThanOrEqual(3);
  });
});
