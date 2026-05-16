import type { SourceFamily } from "./types";

export const sourceFamilies: SourceFamily[] = [
  {
    id: "official_provider_docs",
    label: "Official Provider Docs",
    description:
      "Primary documentation for API behavior, model docs, tool and function calling, model capabilities, and SDK usage.",
    trustType: "primary",
    freshnessNeed: "high",
    usefulFor: [
      "API behavior",
      "model capabilities",
      "tool and function calling",
      "structured outputs",
      "SDK usage",
      "version-specific parameters"
    ],
    notGoodFor: [
      "independent performance measurement",
      "real-world bug frequency",
      "cross-provider cost normalization",
      "practitioner adoption signal"
    ],
    exampleDomains: [
      "platform.openai.com",
      "docs.anthropic.com",
      "ai.google.dev",
      "cloud.google.com/vertex-ai",
      "docs.mistral.ai",
      "docs.cohere.com",
      "docs.x.ai"
    ],
    queryHints: [
      "provider docs API reference",
      "model documentation tool calling",
      "SDK reference structured output",
      "model capabilities context window modalities"
    ],
    caveats: [
      "Docs may describe supported behavior before examples cover every edge case.",
      "Provider pages can lag behind changelogs during launches.",
      "Primary docs should be paired with implementation evidence for debugging claims."
    ]
  },
  {
    id: "official_pricing",
    label: "Official Pricing",
    description:
      "Primary pricing and billing sources for current prices, token units, cache pricing, batch pricing, and billing caveats.",
    trustType: "primary",
    freshnessNeed: "very_high",
    usefulFor: [
      "current model pricing",
      "billing mechanics",
      "cache pricing",
      "input and output token costs",
      "batch pricing",
      "rate-limit or billing caveats"
    ],
    notGoodFor: [
      "quality comparison",
      "latency measurement",
      "production reliability",
      "historical pricing unless explicitly archived"
    ],
    exampleDomains: [
      "openai.com/api/pricing",
      "anthropic.com/pricing",
      "ai.google.dev/pricing",
      "cloud.google.com/vertex-ai/pricing",
      "mistral.ai/pricing",
      "cohere.com/pricing"
    ],
    queryHints: [
      "official API pricing model input output tokens",
      "cache pricing batch pricing provider",
      "billing units currency token pricing",
      "rate limits billing caveats pricing"
    ],
    caveats: [
      "Pricing changes frequently and must include the retrieval date.",
      "Units, currencies, cache rules, and batch discounts can differ by provider.",
      "Pricing pages should not be used as evidence for model quality."
    ]
  },
  {
    id: "release_notes",
    label: "Release Notes",
    description:
      "Provider changelogs, developer blogs, and release feeds that track recent model launches, deprecations, API behavior changes, and newly released capabilities.",
    trustType: "primary",
    freshnessNeed: "very_high",
    usefulFor: [
      "model release status",
      "deprecations",
      "new capabilities",
      "API behavior changes",
      "migration windows",
      "GitHub package releases"
    ],
    notGoodFor: [
      "stable long-term performance conclusions",
      "undocumented bug prevalence",
      "normalized pricing comparison",
      "implementation details not mentioned in the release"
    ],
    exampleDomains: [
      "provider changelogs",
      "provider blogs",
      "developer blogs",
      "GitHub releases"
    ],
    queryHints: [
      "provider changelog model release date",
      "API release notes deprecation migration",
      "developer blog new model capability",
      "GitHub releases SDK version"
    ],
    caveats: [
      "Announcements may precede broad availability.",
      "Availability can vary by API channel, region, account tier, or preview status.",
      "Release notes need dates and affected product names to be useful evidence."
    ]
  },
  {
    id: "model_cards",
    label: "Model Cards",
    description:
      "Structured model information about capabilities, limitations, intended use, license, safety notes, context windows, and modalities.",
    trustType: "primary",
    freshnessNeed: "high",
    usefulFor: [
      "model limitations",
      "intended use",
      "license details",
      "safety notes",
      "context window",
      "modality support"
    ],
    notGoodFor: [
      "current API price",
      "live service uptime",
      "independent latency measurement",
      "unreported implementation bugs"
    ],
    exampleDomains: [
      "huggingface.co model cards",
      "provider model pages",
      "GitHub model docs"
    ],
    queryHints: [
      "model card license context window",
      "model page limitations intended use",
      "model docs modalities safety notes",
      "open weights model card hardware"
    ],
    caveats: [
      "Model cards can reflect release-time claims and may not capture later API wrapper changes.",
      "Licenses and usage restrictions need exact source text and version context.",
      "Capability claims should be paired with task-specific evidence when stakes are high."
    ]
  },
  {
    id: "independent_benchmarks",
    label: "Independent Benchmarks",
    description:
      "Independent measurement sources for model comparison, quality, speed, price context, output speed, and latency-style metrics.",
    trustType: "independent_measurement",
    freshnessNeed: "high",
    usefulFor: [
      "model comparison",
      "quality measurement",
      "speed measurement",
      "price context",
      "output speed",
      "latency proxies",
      "broad performance trends"
    ],
    notGoodFor: [
      "provider billing truth",
      "complete task coverage",
      "private workload reliability",
      "API availability status"
    ],
    exampleDomains: [
      "artificialanalysis.ai",
      "lmarena.ai",
      "paperswithcode.com",
      "Stanford AI Index"
    ],
    queryHints: [
      "independent benchmark quality price speed latency",
      "model arena comparison task category",
      "AI Index performance data",
      "output speed latency model benchmark"
    ],
    caveats: [
      "Benchmarks are measurements under specific methods and may not match a private workload.",
      "Use official pricing pages for final billing details.",
      "Arena-style signals can be affected by sample mix and evaluation design."
    ],
    wowValue:
      "Artificial Analysis tracks quality, price, output speed, latency-style metrics, and provider comparisons; Stanford AI Index gives broader data-driven AI performance context."
  },
  {
    id: "agent_benchmarks",
    label: "Agent Benchmarks",
    description:
      "Benchmarks for agentic performance, browser or tool-use performance, end-to-end task success, coding-agent behavior, and web-agent capability.",
    trustType: "independent_measurement",
    freshnessNeed: "medium",
    usefulFor: [
      "agentic task success",
      "browser automation performance",
      "tool-use evaluation",
      "coding-agent evaluation",
      "web-agent capability",
      "end-to-end task completion"
    ],
    notGoodFor: [
      "general chatbot preference",
      "current pricing",
      "API release status",
      "all production environments"
    ],
    exampleDomains: [
      "SWE-bench",
      "OSWorld",
      "WebArena",
      "Mind2Web",
      "BrowserGym",
      "tau-bench",
      "relevant GitHub benchmark repos"
    ],
    queryHints: [
      "agent benchmark task success",
      "coding agent benchmark SWE-bench",
      "browser agent benchmark WebArena OSWorld",
      "tool use benchmark tau-bench"
    ],
    caveats: [
      "Agent benchmarks can be sensitive to scaffolding, prompting, tool access, and evaluation harnesses.",
      "Reported scores may not transfer to a user's exact workflow.",
      "Use benchmark repos or papers to understand method and date."
    ]
  },
  {
    id: "research_papers",
    label: "Research Papers",
    description:
      "Research sources for new techniques, architectures, evaluation methods, agent research, and model behavior analysis.",
    trustType: "expert_analysis",
    freshnessNeed: "medium",
    usefulFor: [
      "new techniques",
      "model architectures",
      "evaluation methods",
      "agent research",
      "model behavior analysis",
      "method limitations"
    ],
    notGoodFor: [
      "current product availability",
      "live API pricing",
      "vendor support commitments",
      "universal production guidance"
    ],
    exampleDomains: ["arxiv.org", "openreview.net", "aclanthology.org", "paperswithcode.com"],
    queryHints: [
      "paper method limitations revision date",
      "agent evaluation arxiv benchmark",
      "model behavior analysis paper",
      "replication follow-up work"
    ],
    caveats: [
      "Preprints can change and may not be peer reviewed.",
      "Claims need method context, dataset context, and limitations.",
      "Follow-up work can alter interpretation."
    ]
  },
  {
    id: "github_repos",
    label: "GitHub Repositories",
    description:
      "Repository evidence for actual implementation state, releases, examples, code availability, SDK behavior, and adoption signals.",
    trustType: "implementation_reality",
    freshnessNeed: "high",
    usefulFor: [
      "implementation state",
      "release tags",
      "example code",
      "SDK behavior",
      "dependency versions",
      "project activity"
    ],
    notGoodFor: [
      "complete product documentation",
      "official pricing",
      "independent quality evaluation",
      "private support commitments"
    ],
    exampleDomains: ["github.com"],
    queryHints: [
      "GitHub repo SDK examples release",
      "implementation source package version",
      "README API usage example",
      "tag release notes changelog"
    ],
    caveats: [
      "README examples can be stale relative to code.",
      "Stars and forks are adoption signals, not correctness proof.",
      "Branches, tags, and package releases can disagree."
    ]
  },
  {
    id: "github_issues_discussions",
    label: "GitHub Issues And Discussions",
    description:
      "Real-world reports for bugs, undocumented limitations, breaking changes, installation problems, confusing errors, and edge cases.",
    trustType: "implementation_reality",
    freshnessNeed: "high",
    usefulFor: [
      "real-world bugs",
      "undocumented limitations",
      "breaking changes",
      "installation problems",
      "edge cases",
      "maintainer responses"
    ],
    notGoodFor: [
      "official product guarantees",
      "general model quality",
      "current pricing",
      "broad market context"
    ],
    exampleDomains: ["GitHub Issues", "GitHub Discussions"],
    queryHints: [
      "GitHub issue exact error message",
      "discussion breaking change SDK version",
      "installation problem maintainer response",
      "undocumented limitation issue"
    ],
    caveats: [
      "Issue reports are often anecdotal and environment-specific.",
      "Closed issues can be resolved only in certain versions.",
      "Maintainer comments carry more weight than unrelated comments."
    ]
  },
  {
    id: "browser_platform_docs",
    label: "Browser Platform Docs",
    description:
      "Browser platform sources for Chrome extension APIs, Chrome built-in AI, Prompt API, Summarizer API, origin trial status, browser availability, and browser constraints.",
    trustType: "primary",
    freshnessNeed: "very_high",
    usefulFor: [
      "Chrome extension APIs",
      "Chrome built-in AI",
      "browser-managed Gemini Nano",
      "Prompt API",
      "Summarizer API",
      "Origin Trial status",
      "browser version and channel constraints"
    ],
    notGoodFor: [
      "server-side API pricing",
      "cross-browser support assumptions",
      "general model comparison",
      "cloud deployment guidance"
    ],
    exampleDomains: ["developer.chrome.com", "chromestatus.com", "web.dev", "github.com/GoogleChrome"],
    queryHints: [
      "Chrome built-in AI Gemini Nano docs",
      "Prompt API ChromeStatus availability",
      "Summarizer API origin trial",
      "Chrome extension AI API requirements flags"
    ],
    caveats: [
      "Browser AI availability can depend on Chrome version, channel, flags, origin trials, device capability, and policy.",
      "Browser-managed model behavior should not be inferred from cloud Gemini APIs.",
      "Fallback behavior needs explicit evidence."
    ],
    wowValue:
      "Chrome built-in AI docs are the primary place to verify browser-managed Gemini Nano and AI API availability details."
  },
  {
    id: "open_source_model_hubs",
    label: "Open Source Model Hubs",
    description:
      "Open-source and local model sources for model artifacts, quantizations, licenses, runtime compatibility, and local deployment notes.",
    trustType: "implementation_reality",
    freshnessNeed: "high",
    usefulFor: [
      "open-source model discovery",
      "local model availability",
      "quantizations",
      "licenses",
      "runtime compatibility",
      "hardware requirements"
    ],
    notGoodFor: [
      "managed API uptime",
      "official cloud pricing",
      "complete safety evaluation",
      "all downstream fine-tune quality"
    ],
    exampleDomains: [
      "huggingface.co",
      "ollama.com",
      "modelscope.cn",
      "lmstudio.ai",
      "llama.cpp related repos"
    ],
    queryHints: [
      "open model hub license quantization",
      "local model runtime compatibility",
      "Ollama model hardware requirements",
      "llama.cpp quant support context"
    ],
    caveats: [
      "Uploaded artifacts can differ from the original model release.",
      "Quantized variants need separate compatibility and quality context.",
      "License and acceptable-use terms must be checked on the specific artifact."
    ]
  },
  {
    id: "ai_infrastructure",
    label: "AI Infrastructure",
    description:
      "Infrastructure sources for inference providers, serving runtimes, vector databases, observability, deployment, and local or cloud tradeoffs.",
    trustType: "implementation_reality",
    freshnessNeed: "high",
    usefulFor: [
      "inference providers",
      "serving runtimes",
      "vector databases",
      "observability",
      "deployment constraints",
      "local and cloud tradeoffs",
      "caching and eval support"
    ],
    notGoodFor: [
      "model safety claims",
      "general research conclusions",
      "browser API availability",
      "final workload fit without testing"
    ],
    exampleDomains: [
      "vllm.ai",
      "modal.com",
      "replicate.com",
      "together.ai",
      "fireworks.ai",
      "groq.com",
      "cerebras.ai",
      "cloudflare.com/developer-platform",
      "langfuse.com",
      "helicone.ai"
    ],
    queryHints: [
      "inference provider supported models pricing latency",
      "serving runtime deployment constraints",
      "observability evals caching AI infrastructure",
      "vector database runtime integration"
    ],
    caveats: [
      "Vendor claims need workload-specific validation.",
      "Supported models, regions, and limits can change quickly.",
      "Infrastructure choices should account for lock-in, observability, and operational constraints."
    ]
  },
  {
    id: "technical_blogs",
    label: "Technical Blogs",
    description:
      "Expert analysis and engineering writing for implementation context, emerging practices, nuanced interpretation, and field-tested patterns.",
    trustType: "expert_analysis",
    freshnessNeed: "medium",
    usefulFor: [
      "expert analysis",
      "implementation context",
      "emerging practices",
      "nuanced interpretation",
      "field-tested patterns",
      "tradeoff framing"
    ],
    notGoodFor: [
      "official pricing truth",
      "API contract guarantees",
      "complete benchmark coverage",
      "universal conclusions"
    ],
    exampleDomains: [
      "simonwillison.net",
      "latent.space",
      "interconnects.ai",
      "semianalysis.com",
      "company engineering blogs"
    ],
    queryHints: [
      "technical blog implementation notes AI API",
      "expert analysis model release context",
      "engineering blog prompt caching tools",
      "AI infrastructure tradeoffs analysis"
    ],
    caveats: [
      "Blogs can be selective and opinionated.",
      "Dates matter because AI platform behavior changes rapidly.",
      "Analysis should be separated from primary-source evidence."
    ]
  },
  {
    id: "community_discussion",
    label: "Community Discussion",
    description:
      "Practitioner discussion for field reports, adoption signals, confusion, hidden issues, and rough sentiment around AI tools and models.",
    trustType: "community_signal",
    freshnessNeed: "medium",
    usefulFor: [
      "practitioner signal",
      "field reports",
      "adoption context",
      "hidden issues",
      "common confusion",
      "workaround discovery"
    ],
    notGoodFor: [
      "official availability",
      "verified pricing",
      "single-source conclusions",
      "controlled benchmark evidence"
    ],
    exampleDomains: [
      "news.ycombinator.com",
      "reddit.com/r/LocalLLaMA",
      "reddit.com/r/MachineLearning",
      "Stack Overflow",
      "vendor forums"
    ],
    queryHints: [
      "field report error workaround",
      "practitioner discussion model API",
      "LocalLLaMA quantization runtime report",
      "Stack Overflow exact error SDK"
    ],
    caveats: [
      "Community reports are anecdotal unless corroborated.",
      "Loud signals can overrepresent unusual failures.",
      "Claims contradicted by primary sources need careful framing."
    ]
  },
  {
    id: "industry_news",
    label: "Industry News",
    description:
      "News and announcement coverage for recent launches, market changes, company context, product context, and broad industry movement.",
    trustType: "news_context",
    freshnessNeed: "high",
    usefulFor: [
      "recent announcements",
      "market changes",
      "company context",
      "product context",
      "launch coverage",
      "industry movement"
    ],
    notGoodFor: [
      "API parameter details",
      "billing units",
      "implementation debugging",
      "technical guarantees"
    ],
    exampleDomains: [
      "The Verge",
      "TechCrunch",
      "VentureBeat",
      "The Decoder",
      "official company announcement posts"
    ],
    queryHints: [
      "AI model announcement date availability",
      "company product launch AI API",
      "market context AI infrastructure",
      "official announcement post product"
    ],
    caveats: [
      "News can summarize or speculate beyond primary sources.",
      "Use primary announcements for exact release, availability, or capability claims.",
      "Fast-moving stories need date context."
    ]
  }
];
