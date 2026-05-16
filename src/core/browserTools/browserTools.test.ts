import { describe, expect, it, vi } from "vitest";
import {
  executeBrowserToolPlan,
  parseBrowserToolPlanJson,
  validateBrowserToolPlan,
  type BrowserToolPlan,
  type BrowserToolTransport
} from "./index";
import { buildCompactResearchContext } from "../aiResearchMap";

const validPlan: BrowserToolPlan = {
  version: 1,
  reason: "Search once and extract the active page.",
  calls: [
    {
      id: "search-1",
      name: "browser_search",
      input: {
        query: "Chrome extension side panel API"
      }
    },
    {
      id: "extract-1",
      name: "browser_extract_page",
      input: {
        target: "active_tab",
        maxChars: 2000
      }
    }
  ]
};

describe("browser tool plan validation", () => {
  it("accepts a valid BrowserToolPlan", () => {
    expect(validateBrowserToolPlan(validPlan)).toEqual({
      valid: true,
      plan: validPlan,
      errors: []
    });
  });

  it("rejects unknown tool names", () => {
    const result = validateBrowserToolPlan({
      version: 1,
      calls: [{ id: "bad-1", name: "delete_everything", input: {} }]
    });

    expect(result.valid).toBe(false);
    expect(result.errors.map((error) => error.path)).toContain("$.calls[0].name");
  });

  it("rejects forbidden final-answer fields", () => {
    const result = validateBrowserToolPlan({
      version: 1,
      answer: "Here is the final answer.",
      calls: []
    });

    expect(result.valid).toBe(false);
    expect(result.errors.map((error) => error.path)).toContain("$.answer");
  });

  it("rejects unknown top-level, call-level, input-level, and readiness fields", () => {
    const result = validateBrowserToolPlan({
      version: 1,
      calls: [
        {
          id: "extract-1",
          name: "browser_extract_page",
          input: {
            target: "active_tab",
            maxChars: 2000,
            clickSelector: "#buy",
            readiness: {
              timeoutMs: 5000,
              clickWhenReady: true
            }
          },
          hiddenAction: "click"
        }
      ],
      internalTool: "browser_click"
    });

    expect(result.valid).toBe(false);
    expect(result.errors.map((error) => error.path)).toEqual(
      expect.arrayContaining([
        "$.internalTool",
        "$.calls[0].hiddenAction",
        "$.calls[0].input.clickSelector",
        "$.calls[0].input.readiness.clickWhenReady"
      ])
    );
  });

  it("allows larger call lists when each call is valid", () => {
    const result = validateBrowserToolPlan({
      version: 1,
      calls: Array.from({ length: 5 }, (_, index) => ({
        id: `search-${index + 1}`,
        name: "browser_search",
        input: { query: `query ${index + 1}` }
      }))
    });

    expect(result.valid).toBe(true);
  });

  it("rejects unsafe URLs for open and navigate calls", () => {
    const openResult = validateBrowserToolPlan({
      version: 1,
      calls: [{ id: "open-1", name: "browser_open_tab", input: { url: "javascript:alert(1)" } }]
    });
    const navigateResult = validateBrowserToolPlan({
      version: 1,
      calls: [{ id: "nav-1", name: "browser_navigate_tab", input: { tabId: 3, url: "chrome://settings" } }]
    });

    expect(openResult.valid).toBe(false);
    expect(openResult.errors.map((error) => error.path)).toContain("$.calls[0].input.url");
    expect(navigateResult.valid).toBe(false);
    expect(navigateResult.errors.map((error) => error.path)).toContain("$.calls[0].input.url");
  });

  it("rejects invalid wait-for-ready numeric inputs", () => {
    const result = validateBrowserToolPlan({
      version: 1,
      calls: [
        {
          id: "wait-1",
          name: "browser_wait_for_page_ready",
          input: {
            timeoutMs: 0,
            minTextChars: -20,
            stableMs: 2.5
          }
        }
      ]
    });

    expect(result.valid).toBe(false);
    expect(result.errors.map((error) => error.path)).toEqual([
      "$.calls[0].input.timeoutMs",
      "$.calls[0].input.minTextChars",
      "$.calls[0].input.stableMs"
    ]);
  });

  it("accepts valid wait-for-ready input", () => {
    const result = validateBrowserToolPlan({
      version: 1,
      calls: [
        {
          id: "wait-1",
          name: "browser_wait_for_page_ready",
          input: {
            tabId: 3,
            timeoutMs: 5000,
            minTextChars: 300,
            stableMs: 500
          }
        }
      ]
    });

    expect(result.valid).toBe(true);
  });

  it("accepts extract-level readiness overrides", () => {
    const result = validateBrowserToolPlan({
      version: 1,
      calls: [
        {
          id: "extract-1",
          name: "browser_extract_page",
          input: {
            tabId: 0,
            maxChars: 2000,
            readiness: {
              timeoutMs: 15000,
              minTextChars: 120,
              stableMs: 500
            }
          }
        }
      ]
    });

    expect(result.valid).toBe(true);
  });

  it("accepts non-negative tabId placeholders", () => {
    const result = validateBrowserToolPlan({
      version: 1,
      calls: [
        {
          id: "nav-1",
          name: "browser_navigate_tab",
          input: {
            tabId: 0,
            url: "https://example.com"
          }
        },
        {
          id: "close-1",
          name: "browser_close_tab",
          input: {
            tabId: 0
          }
        },
        {
          id: "wait-1",
          name: "browser_wait_for_page_ready",
          input: {
            tabId: 0
          }
        },
        {
          id: "extract-1",
          name: "browser_extract_page",
          input: {
            tabId: 0,
            maxChars: 100
          }
        }
      ]
    });

    expect(result.valid).toBe(true);
  });

  it("parses fenced JSON plans from model output", () => {
    const result = parseBrowserToolPlanJson(`\`\`\`json\n${JSON.stringify(validPlan)}\n\`\`\``);

    expect(result.valid).toBe(true);
  });

  it("rejects malformed JSON from model output", () => {
    const result = parseBrowserToolPlanJson('{"version":1,"calls":[}');

    expect(result.valid).toBe(false);
    expect(result.errors[0]?.message).toMatch(/not valid JSON/i);
  });
});

describe("browser tool executor", () => {
  it("does not execute invalid plans", async () => {
    const transport = vi.fn<BrowserToolTransport>();

    await expect(
      executeBrowserToolPlan({ version: 1, calls: [{ id: "bad-1", name: "unknown", input: {} }] }, transport)
    ).rejects.toThrow(/Invalid browser tool plan/);
    expect(transport).not.toHaveBeenCalled();
  });

  it("executes search candidates in a single controlled tab instead of model-specified navigation", async () => {
    const transport = vi.fn<BrowserToolTransport>((call) => {
      if (call.name === "browser_search") {
        if (call.id === "search") {
          return Promise.resolve({
            callId: call.id,
            toolName: call.name,
            ok: true,
            summary: "search collected",
            searchResults: [
              {
                title: "OpenAI pricing",
                url: "https://openai.com/api/pricing",
                rank: 1,
                snippet: "Pricing",
                sourceFamily: "official_pricing"
              },
              {
                title: "Anthropic pricing",
                url: "https://www.anthropic.com/pricing",
                rank: 2,
                snippet: "Billing",
                sourceFamily: "official_pricing"
              }
            ]
          });
        }

        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "search collected",
          searchResults: [
            {
              title: "Follow-up docs",
              url: "https://docs.example.com/follow-up",
              rank: 1,
              snippet: "Follow-up evidence",
              sourceFamily: "official_source"
            }
          ]
        });
      }

      if (call.name === "browser_open_tab") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "open",
          tabId: 88,
          url: call.input.url,
          title: "open"
        });
      }

      if (call.name === "browser_navigate_tab") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "navigate",
          tabId: call.input.tabId,
          url: call.input.url,
          title: "navigate"
        });
      }

      if (call.name === "browser_wait_for_page_ready") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "ready",
          tabId: call.input.tabId ?? 88,
          waitedMs: 12,
          readyState: "complete"
        });
      }

      return Promise.resolve({
        callId: call.id,
        toolName: call.name,
        ok: true,
        summary: "extract",
        tabId: call.input.tabId ?? 88,
        text: "evidence",
        textChars: 8,
        waitedMs: 12
      });
    });

    const plan: BrowserToolPlan = {
      version: 1,
      calls: [
        {
          id: "search",
          name: "browser_search",
          input: { query: "pricing" }
        },
        {
          id: "open-old",
          name: "browser_open_tab",
          input: { url: "https://example.com/legacy" }
        },
        {
          id: "extract-old",
          name: "browser_extract_page",
          input: { maxChars: 500 }
        },
        {
          id: "after",
          name: "browser_search",
          input: { query: "follow-up" }
        }
      ]
    };

    const result = await executeBrowserToolPlan(plan, transport, {
      researchContext: buildCompactResearchContext("How much does cached input cost for this model?")
    });

    const callIds = transport.mock.calls.map(([recorded]) => recorded.id);
    expect(callIds).toEqual([
      "search",
      "search-open-1",
      "search-extract-1",
      "search-nav-2",
      "search-extract-2",
      "after",
      "after-nav-1",
      "after-extract-1"
    ]);
    expect(transport.mock.calls.filter(([recorded]) => recorded.name === "browser_open_tab")).toHaveLength(1);
    expect(result.evidence[1].toolName).toBe("browser_open_tab");
    expect(result.evidence[1].callId).toBe("search-open-1");
    expect(result.evidence[1].url).toBe("https://openai.com/api/pricing");
    expect(result.evidence[3].toolName).toBe("browser_navigate_tab");
    expect(result.evidence[3].url).toBe("https://anthropic.com/pricing");
    expect(result.evidence[6].toolName).toBe("browser_navigate_tab");
    expect(result.evidence[6].callId).toBe("after-nav-1");
    expect(result.evidence[6].tabId).toBe(88);
    expect(result.controlledTabId).toBe(88);
  });

  it("skips duplicate-intent follow-up searches after an earlier successful search", async () => {
    const transport = vi.fn<BrowserToolTransport>((call) => {
      if (call.name === "browser_search") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "search collected",
          searchQuery: call.input.query,
          searchResults: [
            {
              title: "Workflow automation discussion",
              url: "https://reddit.com/r/automation/comments/workflow-tools",
              rank: 1,
              snippet: "Practitioner thread."
            }
          ]
        });
      }

      if (call.name === "browser_open_tab") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "open",
          tabId: 88,
          url: call.input.url
        });
      }

      return Promise.resolve({
        callId: call.id,
        toolName: call.name,
        ok: true,
        summary: "extract",
        tabId: 88,
        url: "https://reddit.com/r/automation/comments/workflow-tools",
        text: "Useful community evidence.",
        textChars: 26
      });
    });

    const result = await executeBrowserToolPlan(
      {
        version: 1,
        calls: [
          {
            id: "search-1",
            name: "browser_search",
            input: { query: "youtube shorts automation tools" }
          },
          {
            id: "search-2",
            name: "browser_search",
            input: { query: "tools automation youtube shorts" }
          }
        ]
      },
      transport,
      {
        researchContext: buildCompactResearchContext("what are people using right now to automate youtube shorts and grow a channel?"),
        userPrompt: "what are people using right now to automate youtube shorts and grow a channel?"
      }
    );

    expect(transport.mock.calls.filter(([recorded]) => recorded.name === "browser_search")).toHaveLength(1);
    expect(result.evidence.find((entry) => entry.callId === "search-2")?.reason).toMatch(/same query intent/i);
  });

  it("opens the controlled research tab visibly for search-driven extraction", async () => {
    const transport = vi.fn<BrowserToolTransport>((call) => {
      if (call.name === "browser_search") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "search collected",
          searchQuery: call.input.query,
          searchResults: [
            {
              title: "Workflow automation discussion",
              url: "https://reddit.com/r/automation/comments/workflow-tools",
              rank: 1,
              snippet: "Practitioner thread."
            }
          ]
        });
      }

      if (call.name === "browser_open_tab") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "open",
          tabId: 88,
          url: call.input.url
        });
      }

      return Promise.resolve({
        callId: call.id,
        toolName: call.name,
        ok: true,
        summary: "extract",
        tabId: 88,
        url: "https://reddit.com/r/automation/comments/workflow-tools",
        text: "Useful community evidence.",
        textChars: 26
      });
    });

    await executeBrowserToolPlan(
      {
        version: 1,
        calls: [
          {
            id: "search-1",
            name: "browser_search",
            input: { query: "youtube shorts automation tools" }
          }
        ]
      },
      transport,
      {
        researchContext: buildCompactResearchContext("what are people using right now to automate youtube shorts and grow a channel?"),
        userPrompt: "what are people using right now to automate youtube shorts and grow a channel?"
      }
    );

    const openCall = transport.mock.calls.find(([recorded]) => recorded.name === "browser_open_tab")?.[0];
    expect(openCall?.input).toMatchObject({
      url: "https://reddit.com/r/automation/comments/workflow-tools",
      active: true
    });
  });

  it("skips extraction for follow-up searches that do not expand coverage", async () => {
    const transport = vi.fn<BrowserToolTransport>((call) => {
      if (call.name === "browser_search") {
        if (call.id === "search-1") {
          return Promise.resolve({
            callId: call.id,
            toolName: call.name,
            ok: true,
            summary: "search collected",
            searchQuery: call.input.query,
            searchResults: [
              {
                title: "Structured outputs docs",
                url: "https://docs.example.com/structured-outputs",
                rank: 1,
                snippet: "Official docs for structured outputs.",
                sourceFamily: "official_provider_docs"
              }
            ]
          });
        }

        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "search collected",
          searchQuery: call.input.query,
          searchResults: [
            {
              title: "Structured outputs quickstart",
              url: "https://docs.example.com/quickstart/structured-outputs",
              rank: 1,
              snippet: "Same docs site, same product area.",
              sourceFamily: "official_provider_docs"
            }
          ]
        });
      }

      if (call.name === "browser_open_tab") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "open",
          tabId: 88,
          url: call.input.url
        });
      }

      if (call.name === "browser_navigate_tab") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "navigate",
          tabId: call.input.tabId,
          url: call.input.url
        });
      }

      return Promise.resolve({
        callId: call.id,
        toolName: call.name,
        ok: true,
        summary: "extract",
        tabId: 88,
        url: "https://docs.example.com/structured-outputs",
        text: "Extracted evidence.",
        textChars: 19
      });
    });

    const result = await executeBrowserToolPlan(
      {
        version: 1,
        calls: [
          {
            id: "search-1",
            name: "browser_search",
            input: { query: "structured outputs limitations documentation" }
          },
          {
            id: "search-2",
            name: "browser_search",
            input: { query: "structured outputs schema reference quickstart" }
          }
        ]
      },
      transport,
      {
        researchContext: buildCompactResearchContext("Do structured outputs have schema limits?"),
        userPrompt: "Do structured outputs have schema limits?"
      }
    );

    expect(transport.mock.calls.map(([recorded]) => recorded.id)).toEqual([
      "search-1",
      "search-1-open-1",
      "search-1-extract-1",
      "search-2"
    ]);
    expect(result.evidence.find((entry) => entry.callId === "search-2")?.reason).toMatch(/did not add new source coverage/i);
  });

  it("widens extraction breadth for field-intelligence prompts", async () => {
    const transport = vi.fn<BrowserToolTransport>((call) => {
      if (call.name === "browser_search") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "search collected",
          searchQuery: call.input.query,
          searchResults: [
            {
              title: "Creator workflow Reddit thread",
              url: "https://reddit.com/r/creators/comments/workflow-stack",
              rank: 1,
              snippet: "Practitioners discuss what they use."
            },
            {
              title: "Independent workflow review",
              url: "https://review.example/creator-workflow",
              rank: 2,
              snippet: "Hands-on review of creator workflow tools."
            },
            {
              title: "Vendor creator workflow comparison",
              url: "https://vendor.example/blog/creator-workflow-tools",
              rank: 3,
              snippet: "Vendor comparison of creator workflow tools."
            },
            {
              title: "Technical breakdown of creator automation",
              url: "https://tech.example/blog/creator-automation-breakdown",
              rank: 4,
              snippet: "Implementation notes and bottlenecks."
            },
            {
              title: "Official creator automation docs",
              url: "https://docs.example.com/creator-automation",
              rank: 5,
              snippet: "Official setup docs."
            },
            {
              title: "GitHub discussion about creator automation",
              url: "https://github.com/org/repo/discussions/123",
              rank: 6,
              snippet: "Maintainer and user discussion."
            }
          ]
        });
      }

      if (call.name === "browser_open_tab") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "open",
          tabId: 88,
          url: call.input.url
        });
      }

      if (call.name === "browser_navigate_tab") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "navigate",
          tabId: call.input.tabId,
          url: call.input.url
        });
      }

      return Promise.resolve({
        callId: call.id,
        toolName: call.name,
        ok: true,
        summary: "extract",
        tabId: call.input.tabId ?? 88,
        url: "https://example.com/source",
        text: "Extracted field-intelligence evidence.",
        textChars: 37
      });
    });

    await executeBrowserToolPlan(
      {
        version: 1,
        calls: [
          {
            id: "search-field",
            name: "browser_search",
            input: { query: "creator workflow automation tools people are using right now" }
          }
        ]
      },
      transport,
      {
        researchContext: buildCompactResearchContext("what are people using right now for creator workflow automation?"),
        userPrompt: "what are people using right now for creator workflow automation?"
      }
    );

    expect(transport.mock.calls.filter(([recorded]) => recorded.name === "browser_extract_page")).toHaveLength(6);
  });

  it("reuses the controlled tab for direct open-tab pipelines", async () => {
    const transport = vi.fn<BrowserToolTransport>((call) => {
      if (call.name === "browser_open_tab") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "open",
          tabId: 88,
          url: call.input.url
        });
      }

      if (call.name === "browser_navigate_tab") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "navigate",
          tabId: call.input.tabId,
          url: call.input.url
        });
      }

      if (call.name === "browser_wait_for_page_ready") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "ready",
          tabId: call.input.tabId ?? 0
        });
      }

      if (call.name === "browser_extract_page") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "extract",
          tabId: call.input.tabId ?? 0,
          text: "evidence",
          textChars: 8
        });
      }

      if (call.name === "browser_close_tab") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "close",
          tabId: call.input.tabId
        });
      }

      return Promise.resolve({
        callId: call.id,
        toolName: call.name,
        ok: true,
        summary: "unused"
      });
    });

    await executeBrowserToolPlan(
      {
        version: 1,
        calls: [
          {
            id: "open-1",
            name: "browser_open_tab",
            input: { url: "https://example.com/one" }
          },
          {
            id: "ready-1",
            name: "browser_wait_for_page_ready",
            input: { tabId: 0 }
          },
          {
            id: "extract-1",
            name: "browser_extract_page",
            input: { tabId: 0 }
          },
          {
            id: "open-2",
            name: "browser_open_tab",
            input: { url: "https://example.com/two" }
          },
          {
            id: "ready-2",
            name: "browser_wait_for_page_ready",
            input: { tabId: 0 }
          },
          {
            id: "extract-2",
            name: "browser_extract_page",
            input: { tabId: 0 }
          }
        ]
      },
      transport
    );

    expect(transport.mock.calls.map(([recorded]) => recorded.name)).toEqual([
      "browser_open_tab",
      "browser_wait_for_page_ready",
      "browser_extract_page",
      "browser_navigate_tab",
      "browser_wait_for_page_ready",
      "browser_extract_page"
    ]);
    expect(transport.mock.calls[1]?.[0].input).toMatchObject({ tabId: 88 });
    expect(transport.mock.calls[2]?.[0].input).toMatchObject({ tabId: 88 });
    expect(transport.mock.calls[3]?.[0]).toMatchObject({
      id: "open-2",
      input: { tabId: 88, url: "https://example.com/two" }
    });
    expect(transport.mock.calls[4]?.[0].input).toMatchObject({ tabId: 88 });
    expect(transport.mock.calls[5]?.[0].input).toMatchObject({ tabId: 88 });
  });

  it("adds deterministic target terms to extraction calls and preserves enriched evidence", async () => {
    const transport = vi.fn<BrowserToolTransport>((call) => {
      if (call.name === "browser_search") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "search collected",
          searchQuery: call.input.query,
          searchResults: [
            {
              title: "Official structured output docs",
              url: "https://docs.example.com/structured-outputs",
              rank: 1,
              snippet: "Structured outputs, schema limits, and examples.",
              sourceFamily: "official_provider_docs"
            }
          ]
        });
      }

      if (call.name === "browser_open_tab") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "open",
          tabId: 88,
          url: call.input.url
        });
      }

      if (call.name === "browser_wait_for_page_ready") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "ready",
          tabId: call.input.tabId ?? 88
        });
      }

      return Promise.resolve({
        callId: call.id,
        toolName: call.name,
        ok: true,
        summary: "extract",
        tabId: call.input.tabId ?? 88,
        url: "https://docs.example.com/structured-outputs",
        title: "Official structured output docs",
        text: "Structured outputs documentation with schema limits.",
        textChars: 900,
        pageStructure: {
          title: "Official structured output docs",
          url: "https://docs.example.com/structured-outputs",
          finalUrl: "https://docs.example.com/structured-outputs",
          readyState: "complete",
          textChars: 900,
          headings: [{ level: 1, text: "Structured outputs" }],
          sectionCandidates: [],
          links: [],
          detectedBlockers: [],
          contentType: "docs",
          extractionConfidence: "high"
        },
        metadata: {
          canonicalUrl: "https://docs.example.com/structured-outputs",
          publishedDate: "2026-04-10"
        },
        matchedSections: [
          {
            heading: "Structured outputs",
            matchedTerms: ["structured outputs", "schema limits"],
            text: "Structured outputs support strict schemas, with documented schema limits.",
            textChars: 71
          }
        ],
        fallbackUsed: false,
        extractionConfidence: "high",
        contentType: "docs"
      });
    });

    const result = await executeBrowserToolPlan(
      {
        version: 1,
        calls: [
          {
            id: "search",
            name: "browser_search",
            input: { query: "structured output schema limits" }
          }
        ]
      },
      transport,
      {
        researchContext: buildCompactResearchContext("Do structured outputs have schema limits?"),
        userPrompt: "Do structured outputs have schema limits?"
      }
    );

    const extractCall = transport.mock.calls.find(([recorded]) => recorded.name === "browser_extract_page")?.[0];
    expect(extractCall?.input).toMatchObject({
      tabId: 88,
      targetTerms: expect.arrayContaining(["structured", "schema", "limits"])
    });

    const extractEvidence = result.evidence.find((entry) => entry.toolName === "browser_extract_page");
    expect(extractEvidence?.pageStructure?.contentType).toBe("docs");
    expect(extractEvidence?.metadata?.publishedDate).toBe("2026-04-10");
    expect(extractEvidence?.matchedSections?.[0]?.heading).toBe("Structured outputs");
    expect(extractEvidence?.sourceClassification?.sourceType).toBe("official_docs");
  });

  it("filters search-engine shell candidates before controlled extraction", async () => {
    const transport = vi.fn<BrowserToolTransport>((call) => {
      if (call.name === "browser_search") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "search collected",
          searchResults: [
            {
              title: "Related search",
              url: "https://www.google.com/search?q=related+query",
              rank: 1
            },
            {
              title: "Google Search Help",
              url: "https://support.google.com/websearch?topic=337886",
              rank: 2
            },
            {
              title: "Google Search Help Answer",
              url: "https://support.google.com/websearch/answer/134479?hl=en",
              rank: 3
            },
            {
              title: "Real result",
              url: "https://example.com/source",
              rank: 4
            }
          ]
        });
      }

      if (call.name === "browser_open_tab") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "open",
          tabId: 88,
          url: call.input.url
        });
      }

      return Promise.resolve({
        callId: call.id,
        toolName: call.name,
        ok: true,
        summary: "ok",
        tabId: call.input.tabId ?? 88
      });
    });

    await executeBrowserToolPlan(
      {
        version: 1,
        calls: [
          {
            id: "search",
            name: "browser_search",
            input: { query: "related queries" }
          }
        ]
      },
      transport
    );

    const opened = transport.mock.calls.find(([recorded]) => recorded.name === "browser_open_tab")?.[0];
    expect(opened).toMatchObject({
      input: { url: "https://example.com/source" }
    });
  });

  it("executes validated calls in order and returns compact evidence", async () => {
    const transport = vi.fn<BrowserToolTransport>(async (call) => ({
      callId: call.id,
      toolName: call.name,
      ok: true,
      summary: "ok",
      text: "x".repeat(13000),
      waitedMs: 25
    }));

    const result = await executeBrowserToolPlan(
      {
        version: 1,
        calls: [
          {
            id: "extract-compact",
            name: "browser_extract_page",
            input: { target: "active_tab", maxChars: 2000 }
          }
        ]
      },
      transport
    );

    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls.map(([call]) => call.id)).toEqual(["extract-compact"]);
    expect(result.evidence[0].text?.length).toBe(12000);
    expect(result.evidence[0].waitedMs).toBe(25);
  });

  it("records transport failures as evidence instead of executing arbitrary fallback behavior", async () => {
    const transport = vi.fn<BrowserToolTransport>(async () => {
      throw new Error("blocked by Chrome");
    });

    const result = await executeBrowserToolPlan(
      {
        version: 1,
        calls: [
          {
            id: "extract-fail",
            name: "browser_extract_page",
            input: { target: "active_tab", maxChars: 2000 }
          }
        ]
      },
      transport
    );

    expect(result.evidence).toHaveLength(1);
    expect(result.evidence.every((evidence) => evidence.ok === false)).toBe(true);
    expect(result.evidence[0].error).toBe("blocked by Chrome");
  });

  it("converts non-evidence tool output into failure evidence", async () => {
    const transport = vi.fn<BrowserToolTransport>(async () => "Here is the final answer." as never);

    const result = await executeBrowserToolPlan(
      {
        version: 1,
        calls: [
          {
            id: "extract-invalid",
            name: "browser_extract_page",
            input: { target: "active_tab", maxChars: 2000 }
          }
        ]
      },
      transport
    );

    expect(result.evidence).toHaveLength(1);
    expect(result.evidence.every((evidence) => evidence.ok === false)).toBe(true);
    expect(result.evidence[0].error).toBe("Browser tool returned invalid evidence object.");
  });

  it("attaches selected-candidate context to extraction evidence and preserves it on fallback", async () => {
    const transport = vi.fn<BrowserToolTransport>((call) => {
      if (call.name === "browser_search") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "search collected",
          searchResults: [
            {
              title: "OpenAI docs",
              url: "https://openai.com/docs/ai/intro",
              rank: 1,
              snippet: "Official documentation",
              sourceFamily: "official_source"
            }
          ]
        });
      }

      if (call.name === "browser_open_tab") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "open",
          tabId: 88,
          url: "https://openai.com/docs/ai/intro",
          title: "OpenAI docs"
        });
      }

      if (call.name === "browser_wait_for_page_ready") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "ready",
          tabId: call.input.tabId ?? 88,
          readyState: "complete",
          waitedMs: 12
        });
      }

      return Promise.reject(new Error("content blocked by policy"));
    });

    const result = await executeBrowserToolPlan(
      {
        version: 1,
        calls: [
          {
            id: "search",
            name: "browser_search",
            input: { query: "is n8n worth using for AI automations" }
          },
          {
            id: "extract-old",
            name: "browser_extract_page",
            input: { maxChars: 500 }
          }
        ]
      },
      transport
    );

    expect(result.evidence).toHaveLength(3);
    const openEvidence = result.evidence[1];
    const extractEvidence = result.evidence[2];

    expect(openEvidence.ok).toBe(true);
    expect(openEvidence.selectedUrl).toBe("https://openai.com/docs/ai/intro");
    expect(openEvidence.finalUrl).toBe("https://openai.com/docs/ai/intro");
    expect(openEvidence.sourceFamily).toBe("official_source");
    expect(openEvidence.candidateIndex).toBe(1);
    expect(openEvidence.stage).toBe("open");

    expect(extractEvidence.ok).toBe(false);
    expect(extractEvidence.stage).toBe("extract");
    expect(extractEvidence.error).toBe("content blocked by policy");
    expect(extractEvidence.errorCode).toBe("BROWSER_TOOL_ERROR");
    expect(extractEvidence.selectedUrl).toBe("https://openai.com/docs/ai/intro");
    expect(extractEvidence.finalUrl).toBe("https://openai.com/docs/ai/intro");
    expect(extractEvidence.sourceFamily).toBe("official_source");
    expect(extractEvidence.candidateIndex).toBe(1);
  });

  it("marks second-pass evidence and avoids excluded URLs and domains during search selection", async () => {
    const transport = vi.fn<BrowserToolTransport>((call) => {
      if (call.name === "browser_search") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "search collected",
          searchQuery: call.input.query,
          searchResults: [
            {
              title: "Excluded URL",
              url: "https://skip.example/article",
              rank: 1
            },
            {
              title: "Excluded domain",
              url: "https://same.example/article",
              rank: 2
            },
            {
              title: "Allowed source",
              url: "https://keep.example/article",
              rank: 3
            }
          ]
        });
      }

      if (call.name === "browser_open_tab") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "open",
          tabId: 88,
          url: call.input.url
        });
      }

      if (call.name === "browser_wait_for_page_ready") {
        return Promise.resolve({
          callId: call.id,
          toolName: call.name,
          ok: true,
          summary: "ready",
          tabId: call.input.tabId ?? 88
        });
      }

      return Promise.resolve({
        callId: call.id,
        toolName: call.name,
        ok: true,
        summary: "extract",
        tabId: call.input.tabId ?? 88,
        url: "https://keep.example/article",
        text: "allowed evidence",
        textChars: 16
      });
    });

    const result = await executeBrowserToolPlan(
      {
        version: 1,
        calls: [
          {
            id: "search",
            name: "browser_search",
            input: { query: "follow up gap query" }
          }
        ]
      },
      transport,
      {
        researchPass: "second",
        excludedUrls: ["https://skip.example/article"],
        excludedDomains: ["same.example"]
      }
    );

    const openedUrls = result.evidence
      .filter((entry) => entry.toolName === "browser_open_tab")
      .map((entry) => entry.selectedUrl ?? entry.url);

    expect(openedUrls).toEqual(["https://keep.example/article"]);
    expect(result.evidence.every((entry) => entry.researchPass === "second")).toBe(true);
    expect(result.evidence[1]?.originSearchQuery).toBe("follow up gap query");
  });
});
