import { describe, expect, it } from "vitest";
import {
  ACTIVE_PAGE_PLUS_RESEARCH_SYNTHESIS_SYSTEM_PROMPT,
  ACTIVE_PAGE_SYNTHESIS_SYSTEM_PROMPT,
  BROWSER_TOOL_PLAN_SYSTEM_PROMPT,
  DIRECT_ANSWER_SYSTEM_PROMPT,
  FINAL_SYNTHESIS_SYSTEM_PROMPT,
  buildActivePageBrowserToolPlan,
  buildActivePageEvidenceMessage,
  buildActivePagePlusResearchEvidenceMessage,
  buildBrowserToolPlanSystemPrompt,
  buildDirectAnswerSystemPrompt,
  buildSupplementalResearchBrowserToolPlan,
  buildSynthesisEvidenceMessage
} from "./anthropicRuntime";
import { buildActivePageResearchSeed } from "./activePageResearchSeed";
import { buildSynthesisEvidencePacket } from "./synthesisEvidence";

describe("anthropic runtime prompts", () => {
  it("builds a deterministic active-page plan without search, navigation, or tabId placeholders", () => {
    const plan = buildActivePageBrowserToolPlan();

    expect(plan.calls.map((call) => call.name)).toEqual([
      "browser_wait_for_page_ready",
      "browser_extract_page"
    ]);
    expect(plan.calls.some((call) => call.name === "browser_search")).toBe(false);
    expect(plan.calls.some((call) => call.name === "browser_open_tab")).toBe(false);
    expect(plan.calls.some((call) => call.name === "browser_navigate_tab")).toBe(false);
    expect(plan.calls.some((call) => call.name === "browser_close_tab")).toBe(false);
    expect(plan.calls[0]?.input).not.toHaveProperty("tabId");
    expect(plan.calls[1]?.input).toMatchObject({ target: "active_tab", maxChars: 7000 });
    expect(plan.calls[1]?.input).not.toHaveProperty("tabId");
  });

  it("keeps active-page synthesis grounded in page evidence without search-candidate language", () => {
    const message = buildActivePageEvidenceMessage(
      {
        page: {
          title: "Pricing",
          url: "https://example.com/pricing",
          domain: "example.com",
          contentType: "marketing",
          structure: {
            title: "Pricing",
            url: "https://example.com/pricing",
            finalUrl: "https://example.com/pricing",
            readyState: "complete",
            textChars: 900,
            headings: [{ level: 1, text: "Pricing" }],
            sectionCandidates: [],
            links: [{ text: "Compare plans", url: "https://example.com/compare" }],
            detectedBlockers: [],
            contentType: "marketing",
            extractionConfidence: "high"
          }
        },
        relevantSections: [],
        keySignals: ["Pricing: Pro includes team features."],
        caveats: [],
        evidenceStatus: "sufficient"
      },
      "what should I click next?"
    );

    expect(ACTIVE_PAGE_SYNTHESIS_SYSTEM_PROMPT).toContain("only source of facts derived from the current browser page");
    expect(ACTIVE_PAGE_SYNTHESIS_SYSTEM_PROMPT).toContain("Do not claim to click");
    expect(message).toContain("For click guidance");
    expect(message).toContain("visible links");
    expect(message).not.toContain("searchCandidates");
  });

  it("builds supplemental research plans as BrowserToolPlan search calls only", () => {
    const seed = {
      queries: ["Acme UltraBook 14 $799 price comparison", "Acme UltraBook 14 reviews"],
      seedTerms: ["Acme UltraBook 14", "$799"]
    };
    const plan = buildSupplementalResearchBrowserToolPlan(seed);

    expect(plan.version).toBe(1);
    expect(plan.calls.map((call) => call.name)).toEqual(["browser_search", "browser_search"]);
    expect(plan.calls.some((call) => call.name === "browser_open_tab")).toBe(false);
    expect(plan.calls.some((call) => call.name === "browser_navigate_tab")).toBe(false);
    expect(plan.calls.some((call) => call.name === "browser_close_tab")).toBe(false);
  });

  it("builds active-page-plus-research synthesis message with both evidence packets", () => {
    const activePagePacket = {
      page: {
        title: "Acme UltraBook 14 - $799",
        url: "https://shop.example.com/item",
        domain: "shop.example.com",
        contentType: "marketing" as const
      },
      selectedTarget: {
        kind: "product" as const,
        price: "$799",
        title: "Acme UltraBook 14",
        text: "Acme UltraBook 14 sale price $799 with 16GB RAM."
      },
      relevantSections: [],
      keySignals: ["Sale price: $799."],
      caveats: [],
      evidenceStatus: "sufficient" as const
    };
    const researchPacket = buildSynthesisEvidencePacket(
      [
        {
          callId: "extract-1",
          toolName: "browser_extract_page",
          ok: true,
          summary: "Extracted page.",
          title: "Acme UltraBook 14 review",
          url: "https://reviews.example.com/acme-ultrabook-14",
          text: "Review evidence says the Acme UltraBook 14 commonly sells near $850 and has solid battery life.",
          textChars: 92
        }
      ],
      "Acme UltraBook 14 price comparison"
    );
    const seed = buildActivePageResearchSeed("is this a good deal?", activePagePacket);
    const message = buildActivePagePlusResearchEvidenceMessage({
      activePagePacket,
      researchPacket,
      seed,
      userPrompt: "is this a good deal?"
    });

    expect(ACTIVE_PAGE_PLUS_RESEARCH_SYNTHESIS_SYSTEM_PROMPT).toContain("Clearly distinguish");
    expect(ACTIVE_PAGE_PLUS_RESEARCH_SYNTHESIS_SYSTEM_PROMPT).toContain("Do not claim to click");
    expect(message).toContain("activePage");
    expect(message).toContain("The user selected this active-page target");
    expect(message).toContain("$799 - Acme UltraBook 14");
    expect(message).toContain("supplementalResearch");
    expect(message).toContain("outside comparison");
    expect(message).toContain("Do not claim to click, buy, submit, fill, navigate, save, or change page state.");
  });

  it("active-page-plus-research message requires caveats for thin page or outside evidence", () => {
    const message = buildActivePagePlusResearchEvidenceMessage({
      activePagePacket: {
        page: {},
        relevantSections: [],
        keySignals: [],
        caveats: ["Only sparse page evidence was available."],
        evidenceStatus: "thin"
      },
      researchPacket: buildSynthesisEvidencePacket([], "is this legit?"),
      seed: {
        queries: ["Example checkout reviews legitimacy trust"],
        seedTerms: ["Example checkout"]
      },
      userPrompt: "is this legit?"
    });

    expect(message).toContain("Active-page caveat");
    expect(message).toContain("Supplemental research caveat");
  });

  it("requires active-page caveats when page evidence is thin or failed", () => {
    const message = buildActivePageEvidenceMessage(
      {
        page: {},
        relevantSections: [],
        keySignals: [],
        caveats: ["Cannot access this page."],
        evidenceStatus: "failed"
      },
      "summarize this"
    );

    expect(message).toContain("lead with what could not be read");
    expect(ACTIVE_PAGE_SYNTHESIS_SYSTEM_PROMPT).toContain("evidenceStatus is thin, none, or failed");
  });

  it("tells active-page synthesis not to overclaim from metadata on thin evidence", () => {
    const message = buildActivePageEvidenceMessage(
      {
        page: {
          title: "Security Questionnaire Automation",
          metadata: {
            description: "Reduce security questionnaire response time by 80% using AI and workflow automation."
          }
        },
        relevantSections: [],
        keySignals: [
          "Metadata description only, not article body: Reduce security questionnaire response time by 80% using AI and workflow automation."
        ],
        caveats: [
          "Only 34 visible characters were extracted.",
          "Only page shell metadata or navigation structure was available; the main page body was not reliably read."
        ],
        evidenceStatus: "thin"
      },
      "what is this page about?"
    );

    expect(message).toContain("lead with what could not be read");
    expect(message).toContain("metadata suggests");
    expect(message).toContain("Do not present metadata, navigation links, or headings as if the main body was read.");
  });

  it("direct-answer prompt forbids pretending browser tools were used", () => {
    expect(DIRECT_ANSWER_SYSTEM_PROMPT).toContain("without claiming to inspect browser pages");
    expect(DIRECT_ANSWER_SYSTEM_PROMPT).toContain("not supported yet");
    expect(DIRECT_ANSWER_SYSTEM_PROMPT).not.toContain("workspace folder");
    expect(DIRECT_ANSWER_SYSTEM_PROMPT).not.toContain("saving files");
  });

  it("adds connected workspace context to direct answer turns", () => {
    const prompt = buildDirectAnswerSystemPrompt({
      connected: true,
      rootName: "mv3.1",
      lastArtifactPath: "research/ai-tools.md"
    });

    expect(prompt).toContain("Selected workspace root name: mv3.1");
    expect(prompt).toContain("Last saved workspace artifact: research/ai-tools.md");
    expect(prompt).toContain("do not invent or claim a full absolute system path");
  });

  it("guides the model toward a controlled single-tab browser plan", () => {
    expect(BROWSER_TOOL_PLAN_SYSTEM_PROMPT).toContain("browser_wait_for_page_ready");
    expect(BROWSER_TOOL_PLAN_SYSTEM_PROMPT).toContain("browser_navigate_tab");
    expect(BROWSER_TOOL_PLAN_SYSTEM_PROMPT).toContain("Prefer one controlled research tab");
    expect(BROWSER_TOOL_PLAN_SYSTEM_PROMPT).toContain("browser_search returns structured");
    expect(BROWSER_TOOL_PLAN_SYSTEM_PROMPT).toContain("browser_extract_page automatically waits for page readiness");
  });

  it("injects compact research context into BrowserToolPlan generation for matched prompts", () => {
    const prompt = buildBrowserToolPlanSystemPrompt("How much does cached input cost for this model?");

    expect(prompt).toContain("Compact research context:");
    expect(prompt).toContain("\"id\":\"pricing_and_billing\"");
    expect(prompt).toContain("\"id\":\"official_pricing\"");
    expect(prompt).toContain("Do not treat advisory context as evidence.");
  });

  it("keeps BrowserToolPlan as the only planner contract and excludes dormant research schemas", () => {
    const prompt = buildBrowserToolPlanSystemPrompt("Can a Chrome extension use Gemini Nano through built-in AI?");

    expect(prompt).toContain("Return exactly one valid JSON object and nothing else.");
    expect(prompt).toContain("BrowserToolPlan must still contain only validated browser tool calls.");
    expect(prompt).not.toContain("\"researchGoal\"");
    expect(prompt).not.toContain("\"questionType\"");
    expect(prompt).not.toContain("\"sourceFamiliesToConsider\"");
    expect(prompt).not.toContain("\"missingEvidence\"");
    expect(prompt).not.toContain("\"suggestedUrlsToOpen\"");
  });

  it("adds staged field-intelligence search guidance without changing the planner schema", () => {
    const prompt = buildBrowserToolPlanSystemPrompt(
      "what are people using right now to automate prospect research and outbound personalization for B2B sales?"
    );

    expect(prompt).toContain("Field-intelligence search sequencing:");
    expect(prompt).toContain("Start with an orientation search aimed at practitioner or community signal");
    expect(prompt).toContain("narrow it toward the repeated entities or failure/success themes");
    expect(prompt).toContain("BrowserToolPlan must still contain only validated browser tool calls.");
  });

  it("tells final synthesis to state evidence failure instead of pretending extraction was strong", () => {
    const message = buildSynthesisEvidenceMessage([
      {
        callId: "extract-1",
        toolName: "browser_extract_page",
        ok: false,
        summary: "Page extraction produced thin or unready evidence.",
        reason: "Timed out waiting for visible text."
      }
    ]);

    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("browser evidence was insufficient");
    expect(message).toContain("Structured research packet for internal use only");
    expect(message).toContain("Use the structured packet silently");
    expect(message).toContain("Search candidates found");
    expect(message).toContain("Internal caveat note");
    expect(message).not.toContain("Compact research context:");
    expect(message).not.toContain("matchedProcesses");
  });

  it("requires source transparency when browser evidence exists", () => {
    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("Evidence used section");
    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("title, domain, source type, date if available, contribution, and caveat");
    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("Ground strong claims visibly");
    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("Use extractedSources as primary evidence");
  });

  it("separates extracted pages from search candidates in the synthesis message", () => {
    const message = buildSynthesisEvidenceMessage([
      {
        callId: "search-1",
        toolName: "browser_search",
        ok: true,
        summary: "Collected candidates.",
        searchResults: [
          {
            title: "n8n alternatives",
            url: "https://example.com/n8n-alternatives",
            snippet: "Snippet only.",
            rank: 1
          }
        ]
      },
      {
        callId: "extract-1",
        toolName: "browser_extract_page",
        ok: true,
        summary: "Extracted page.",
        title: "11 best n8n alternatives",
        url: "https://gumloop.com/blog/n8n-alternatives",
        text: "Feb 16, 2026. This comparison discusses n8n alternatives and tradeoffs.",
        textChars: 76
      }
    ]);

    expect(message).toContain("\"extractedSources\"");
    expect(message).toContain("\"searchCandidates\"");
    expect(message).toContain("Prioritize extracted page content over candidate metadata.");
  });

  it("labels snippet-only evidence as insufficient", () => {
    const message = buildSynthesisEvidenceMessage([
      {
        callId: "search-1",
        toolName: "browser_search",
        ok: true,
        summary: "Collected candidates.",
        searchResults: [
          {
            title: "n8n vs Make",
            url: "https://example.com/n8n-vs-make",
            snippet: "Snippet only.",
            rank: 1
          }
        ]
      }
    ]);

    expect(message).toContain("full source extraction was insufficient");
    expect(message).toContain("avoid strong recommendations from snippets alone");
    expect(message).toContain("Do not treat search candidate metadata as evidence");
  });

  it("includes extracted source title, url, source type, date, and contribution hint when available", () => {
    const message = buildSynthesisEvidenceMessage([
      {
        callId: "extract-1",
        toolName: "browser_extract_page",
        ok: true,
        summary: "Extracted page.",
        title: "Which automation tool is actually worth it in 2026? : r/n8n",
        url: "https://reddit.com/r/n8n/comments/example",
        sourceFamily: "community_discussion",
        text: "Apr 10, 2026. Users discuss n8n self-hosting and workflow friction.",
        textChars: 76
      }
    ]);

    expect(message).toContain("Which automation tool is actually worth it in 2026? : r/n8n");
    expect(message).toContain("https://reddit.com/r/n8n/comments/example");
    expect(message).toContain("community discussion");
    expect(message).toContain("Apr 10, 2026");
    expect(message).toContain("Practitioner signal");
  });

  it("encourages strong claim grounding language", () => {
    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("One reviewer reported");
    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("A vendor comparison page claimed");
    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("A Reddit discussion suggested");
    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("Product Hunt reviews mentioned");
  });

  it("guides field-intelligence answers toward natural explanation before tool lists", () => {
    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("start with a direct plain-English thesis");
    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("Explain the pattern before listing tools");
    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("what parts are actually being automated");
    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("what still needs human judgment");
    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("grouped by job-to-be-done");
  });

  it("distinguishes production automation from growth or decision strategy when relevant", () => {
    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("separate production automation from growth, decision, or iteration strategy");
    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("How I would approach it");
    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("My confidence is moderate");
    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("feedback loop");
    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("retention, conversion, repeatable formats, topic clusters");
  });

  it("lets synthesis use repeated search-candidate tool names as discovery-context examples", () => {
    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("repeated tool or product names from searchCandidates");
    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("discovery-context examples");
  });

  it("does not treat advisory research context as final evidence", () => {
    const message = buildSynthesisEvidenceMessage([
      {
        callId: "extract-1",
        toolName: "browser_extract_page",
        ok: true,
        summary: "Extracted page.",
        title: "Official docs",
        url: "https://docs.example.com",
        text: "Documented behavior.",
        textChars: 20
      }
    ]);

    expect(FINAL_SYNTHESIS_SYSTEM_PROMPT).toContain("Do not treat advisory research context as evidence");
    expect(message).toContain("Do not use compact/advisory research context as evidence");
    expect(message).not.toContain("matchedProcesses");
    expect(message).not.toContain("sourceFamilies");
  });

  it("sends compact packet instead of wholesale raw extracted text", () => {
    const repeatedRawText = Array.from({ length: 80 }, (_, index) =>
      `Sentence ${index} about unrelated navigation footer cookie subscribe content.`
    ).join(" ");
    const relevantSentence = "n8n automation workflows can be self-hosted and compared with Zapier and Make for AI agent workflows.";
    const message = buildSynthesisEvidenceMessage(
      [
        {
          callId: "extract-1",
          toolName: "browser_extract_page",
          ok: true,
          summary: "Extracted page.",
          title: "n8n alternatives",
          url: "https://example.com/n8n-alternatives",
          text: `${repeatedRawText} ${relevantSentence}`,
          textChars: repeatedRawText.length + relevantSentence.length
        }
      ],
      "is n8n still worth using for AI automations?"
    );

    expect(message).toContain(relevantSentence);
    expect(message).not.toContain(repeatedRawText);
    expect(message).not.toContain("\"text\":");
  });

  it("computes compact packet stats and preserves relevant metadata", () => {
    const longExtractedText = [
      "Mar 3, 2026. n8n has better AI features. Make has more integrations. n8n is harder to scale.",
      ...Array.from({ length: 80 }, (_, index) => `Boilerplate paragraph ${index} with generic navigation footer subscribe cookie account text.`)
    ].join(" ");
    const packet = buildSynthesisEvidencePacket(
      [
        {
          callId: "extract-1",
          toolName: "browser_extract_page",
          ok: true,
          summary: "Extracted page.",
          title: "n8n vs Make",
          url: "https://zapier.com/blog/n8n-vs-make",
          sourceFamily: "official_provider_docs",
          trustType: "primary",
          freshnessNeed: "high",
          text: longExtractedText,
          textChars: longExtractedText.length
        }
      ],
      "n8n vs Make AI features"
    );

    expect(packet.summary.payloadStats.rawEvidenceChars).toBeGreaterThan(packet.summary.payloadStats.compactEvidenceChars);
    expect(packet.extractedSources[0]?.title).toBe("n8n vs Make");
    expect(packet.extractedSources[0]?.trustType).toBe("primary");
    expect(packet.extractedSources[0]?.freshnessNeed).toBe("high");
    expect(packet.extractedSources[0]?.relevantExcerpts.length).toBeGreaterThan(0);
    expect(packet.extractedSources[0]?.keySignals.length).toBeGreaterThan(0);
  });
});
