import type { ResearchProcess } from "./types";

export const researchProcesses: ResearchProcess[] = [
  {
    id: "model_comparison",
    label: "Model Comparison",
    description:
      "Use when comparing candidate models for a specific task, including cost, speed, capability, release availability, and field evidence.",
    requiredEvidence: [
      "candidate models",
      "task fit",
      "current pricing or cost proxy",
      "speed, latency, or output-speed evidence when relevant",
      "capability evidence",
      "benchmark or field evidence when available"
    ],
    helpfulEvidence: [
      "model cards",
      "independent benchmark methodology",
      "recent release notes",
      "implementation reports for similar workloads",
      "known limitations"
    ],
    suggestedSourceFamilies: [
      "official_provider_docs",
      "official_pricing",
      "model_cards",
      "independent_benchmarks",
      "technical_blogs",
      "community_discussion"
    ],
    commonFailureModes: [
      "collapsing a task-specific comparison into a universal claim",
      "using stale prices",
      "treating benchmark results as production reliability",
      "ignoring latency or output-speed requirements",
      "assuming availability from announcement text alone"
    ],
    completionSignals: [
      "candidate models and task requirements are named",
      "pricing or cost proxy has date and unit context",
      "capability evidence is separated from benchmark evidence",
      "availability and limitations are stated with source context"
    ],
    avoidClaimingWithoutEvidence: [
      "exact pricing",
      "exact latency",
      "confident ranking",
      "release availability",
      "production reliability"
    ]
  },
  {
    id: "pricing_and_billing",
    label: "Pricing And Billing",
    description:
      "Use when answering cost, billing, cache pricing, batch pricing, token pricing, and pricing caveat questions.",
    requiredEvidence: [
      "official current pricing source",
      "retrieved date",
      "relevant model or service",
      "input, output, cache, or batch pricing if applicable",
      "billing caveats",
      "currency and unit"
    ],
    helpfulEvidence: [
      "pricing examples",
      "rate-limit notes",
      "billing documentation",
      "independent cost calculators only as cross-checks"
    ],
    suggestedSourceFamilies: ["official_pricing", "official_provider_docs", "release_notes"],
    commonFailureModes: [
      "using stale prices",
      "assuming cache discounts",
      "quoting memory-based pricing",
      "mixing token units across providers",
      "omitting currency or retrieved date"
    ],
    completionSignals: [
      "official pricing source is identified",
      "retrieved date is recorded",
      "model or service scope is clear",
      "currency, unit, and relevant billing caveats are captured"
    ],
    avoidClaimingWithoutEvidence: [
      "current exact price",
      "cache discount eligibility",
      "batch discount eligibility",
      "billing behavior outside documented units"
    ]
  },
  {
    id: "release_status",
    label: "Release Status",
    description:
      "Use when checking whether a model, feature, product, SDK version, deprecation, or migration path is released and available.",
    requiredEvidence: [
      "official announcement or changelog",
      "date",
      "affected models or products",
      "availability, channel, or region if relevant",
      "deprecation or migration notes"
    ],
    helpfulEvidence: [
      "developer blog examples",
      "SDK release tags",
      "status pages",
      "GitHub release notes",
      "recent implementation reports"
    ],
    suggestedSourceFamilies: ["release_notes", "official_provider_docs", "github_repos", "industry_news"],
    commonFailureModes: [
      "confusing announcement with availability",
      "missing preview or beta caveats",
      "omitting date context",
      "ignoring regional or account constraints"
    ],
    completionSignals: [
      "release date and source are captured",
      "affected products are named",
      "availability channel is identified when relevant",
      "migration or deprecation notes are checked"
    ],
    avoidClaimingWithoutEvidence: [
      "general availability",
      "regional availability",
      "deprecation deadlines",
      "API compatibility"
    ]
  },
  {
    id: "api_capability",
    label: "API Capability",
    description:
      "Use when checking whether an AI API supports a feature, parameter, tool-calling pattern, SDK behavior, or model capability.",
    requiredEvidence: [
      "official docs",
      "SDK or API references",
      "examples",
      "limitations",
      "version-specific behavior"
    ],
    helpfulEvidence: [
      "release notes",
      "GitHub examples",
      "GitHub issues for edge cases",
      "technical blog walkthroughs"
    ],
    suggestedSourceFamilies: [
      "official_provider_docs",
      "release_notes",
      "github_repos",
      "github_issues_discussions",
      "technical_blogs"
    ],
    commonFailureModes: [
      "assuming one provider's parameter works in another API",
      "ignoring SDK version",
      "copying examples from older APIs",
      "missing documented limitations"
    ],
    completionSignals: [
      "official reference and example are found",
      "SDK or API version is recorded",
      "limitations are identified",
      "edge-case reports are checked when relevant"
    ],
    avoidClaimingWithoutEvidence: [
      "feature support",
      "parameter compatibility",
      "structured output guarantees",
      "tool-calling behavior across models"
    ]
  },
  {
    id: "browser_ai_capability",
    label: "Browser AI Capability",
    description:
      "Use for Chrome built-in AI, browser-managed Gemini Nano, Prompt API, Summarizer API, extension availability, browser constraints, and fallback behavior.",
    requiredEvidence: [
      "Chrome developer docs",
      "ChromeStatus, version, or channel info",
      "extension availability",
      "flags, origin trial, or preview requirements if relevant",
      "fallback behavior"
    ],
    helpfulEvidence: [
      "web.dev articles",
      "GoogleChrome GitHub repositories",
      "issue discussions",
      "browser compatibility notes",
      "device or policy constraints"
    ],
    suggestedSourceFamilies: [
      "browser_platform_docs",
      "github_repos",
      "github_issues_discussions",
      "technical_blogs",
      "community_discussion"
    ],
    commonFailureModes: [
      "confusing browser-managed models with cloud APIs",
      "ignoring Chrome version or channel requirements",
      "missing origin trial or flag requirements",
      "assuming extension support without evidence",
      "omitting fallback behavior"
    ],
    completionSignals: [
      "Chrome source is identified",
      "version and channel context are recorded",
      "extension constraints are checked",
      "preview or origin trial requirements are captured",
      "fallback behavior is explicit"
    ],
    avoidClaimingWithoutEvidence: [
      "Chrome availability",
      "Gemini Nano availability",
      "extension compatibility",
      "offline behavior",
      "fallback support"
    ]
  },
  {
    id: "agent_tooling",
    label: "Agent Tooling",
    description:
      "Use when evaluating tool/function-calling support, structured outputs, latency and cost relevance, examples, and reliability evidence for agent workflows.",
    requiredEvidence: [
      "tool or function-calling support",
      "structured output support",
      "latency or cost relevance",
      "examples or docs",
      "task-specific reliability evidence"
    ],
    helpfulEvidence: [
      "agent benchmark evidence",
      "SDK examples",
      "GitHub issues",
      "technical blog implementation notes",
      "field reports"
    ],
    suggestedSourceFamilies: [
      "official_provider_docs",
      "agent_benchmarks",
      "github_repos",
      "github_issues_discussions",
      "technical_blogs",
      "community_discussion"
    ],
    commonFailureModes: [
      "treating tool-call syntax as end-to-end reliability",
      "ignoring latency and retry cost",
      "missing structured output limitations",
      "assuming examples cover production edge cases"
    ],
    completionSignals: [
      "tooling support is documented",
      "structured output behavior is checked",
      "cost and latency relevance are named",
      "task-specific reliability evidence is separated from API capability evidence"
    ],
    avoidClaimingWithoutEvidence: [
      "agent reliability",
      "tool-call correctness",
      "structured output robustness",
      "end-to-end task success"
    ]
  },
  {
    id: "coding_agent_evaluation",
    label: "Coding Agent Evaluation",
    description:
      "Use when evaluating coding agents, IDE integrations, coding benchmarks, agent benchmarks, and practical implementation reports.",
    requiredEvidence: [
      "coding benchmark evidence",
      "agent benchmark evidence",
      "IDE or tooling integration notes",
      "GitHub issues or real implementation reports"
    ],
    helpfulEvidence: [
      "SWE-bench context",
      "repository examples",
      "release notes",
      "community field reports",
      "known workflow constraints"
    ],
    suggestedSourceFamilies: [
      "agent_benchmarks",
      "github_repos",
      "github_issues_discussions",
      "official_provider_docs",
      "technical_blogs",
      "community_discussion"
    ],
    commonFailureModes: [
      "assuming benchmark scores transfer to a private repo",
      "ignoring tool scaffolding",
      "missing IDE integration constraints",
      "treating demos as reliability evidence"
    ],
    completionSignals: [
      "coding task type is identified",
      "benchmark method context is captured",
      "tooling integration constraints are checked",
      "implementation reports are date-scoped"
    ],
    avoidClaimingWithoutEvidence: [
      "private repo success",
      "coding-agent reliability",
      "IDE compatibility",
      "bug-fix success rate"
    ]
  },
  {
    id: "open_source_local_model",
    label: "Open Source Local Model",
    description:
      "Use when researching open-source or local models, including license, release date, hardware/runtime requirements, quantization, support, and task fit.",
    requiredEvidence: [
      "model card",
      "license",
      "release date",
      "hardware or runtime requirements",
      "quantization or support",
      "benchmark or task fit",
      "community reports"
    ],
    helpfulEvidence: [
      "runtime documentation",
      "download artifact details",
      "GitHub issues",
      "local inference examples",
      "known compatibility notes"
    ],
    suggestedSourceFamilies: [
      "open_source_model_hubs",
      "model_cards",
      "github_repos",
      "github_issues_discussions",
      "independent_benchmarks",
      "community_discussion"
    ],
    commonFailureModes: [
      "ignoring license restrictions",
      "mixing base models with quantized variants",
      "omitting hardware requirements",
      "assuming hosted benchmark results match local runtimes"
    ],
    completionSignals: [
      "model artifact and license are identified",
      "release date is recorded",
      "runtime and hardware requirements are captured",
      "quantization or variant context is explicit"
    ],
    avoidClaimingWithoutEvidence: [
      "commercial usability",
      "local performance",
      "runtime compatibility",
      "hardware fit",
      "quality of a quantized variant"
    ]
  },
  {
    id: "implementation_debugging",
    label: "Implementation Debugging",
    description:
      "Use when investigating errors, broken examples, failing SDK calls, installation problems, recent breaking changes, and reproducible AI implementation issues.",
    requiredEvidence: [
      "official docs",
      "error-specific search",
      "GitHub issues",
      "SDK version",
      "recent breaking changes",
      "reproducible examples"
    ],
    helpfulEvidence: [
      "minimal reproduction",
      "stack trace",
      "package lock context",
      "maintainer comments",
      "release notes"
    ],
    suggestedSourceFamilies: [
      "official_provider_docs",
      "github_issues_discussions",
      "github_repos",
      "release_notes",
      "community_discussion"
    ],
    commonFailureModes: [
      "debugging without exact error text",
      "ignoring SDK version",
      "copying stale examples",
      "missing recent breaking changes",
      "treating one workaround as a general fix"
    ],
    completionSignals: [
      "exact error and environment are captured",
      "SDK version is identified",
      "official behavior is checked",
      "similar issues and release changes are reviewed",
      "reproduction scope is clear"
    ],
    avoidClaimingWithoutEvidence: [
      "root cause",
      "fix applicability",
      "SDK bug status",
      "breaking-change impact"
    ]
  },
  {
    id: "ai_infrastructure_selection",
    label: "AI Infrastructure Selection",
    description:
      "Use when selecting inference providers, runtimes, observability tools, vector stores, deployment patterns, or local/cloud infrastructure for AI systems.",
    requiredEvidence: [
      "supported models",
      "pricing",
      "latency or performance claims",
      "deployment or runtime constraints",
      "observability, evals, or caching support",
      "vendor lock-in notes"
    ],
    helpfulEvidence: [
      "service limits",
      "region support",
      "integration examples",
      "customer engineering notes",
      "community implementation reports"
    ],
    suggestedSourceFamilies: [
      "ai_infrastructure",
      "official_pricing",
      "github_repos",
      "github_issues_discussions",
      "technical_blogs",
      "community_discussion"
    ],
    commonFailureModes: [
      "selecting based on headline latency alone",
      "ignoring deployment constraints",
      "missing observability or eval needs",
      "understating vendor lock-in",
      "forgetting region, quota, or model availability"
    ],
    completionSignals: [
      "supported models and deployment constraints are listed",
      "pricing source and units are captured",
      "performance claims are source-scoped",
      "observability, evals, caching, and lock-in are considered"
    ],
    avoidClaimingWithoutEvidence: [
      "workload performance",
      "cost at scale",
      "operational reliability",
      "migration ease"
    ]
  },
  {
    id: "research_paper_context",
    label: "Research Paper Context",
    description:
      "Use when interpreting a paper, method, evaluation, claimed result, limitations, and follow-up or replication context.",
    requiredEvidence: [
      "paper or source",
      "publication or revision date",
      "method",
      "claimed result",
      "limitations",
      "follow-up work or replications if available"
    ],
    helpfulEvidence: [
      "code repository",
      "benchmark dataset",
      "citations",
      "author notes",
      "independent analysis"
    ],
    suggestedSourceFamilies: [
      "research_papers",
      "github_repos",
      "independent_benchmarks",
      "technical_blogs",
      "community_discussion"
    ],
    commonFailureModes: [
      "quoting a claim without method context",
      "ignoring revision date",
      "missing limitations",
      "treating a preprint as settled consensus",
      "omitting follow-up work"
    ],
    completionSignals: [
      "source and revision date are recorded",
      "method and claimed result are separated",
      "limitations are captured",
      "replication or follow-up context is checked when available"
    ],
    avoidClaimingWithoutEvidence: [
      "generalized result",
      "replication status",
      "production applicability",
      "consensus"
    ]
  },
  {
    id: "field_intelligence",
    label: "Field Intelligence",
    description:
      "Use when gathering practical signals from practitioners, communities, issues, blogs, and news while keeping anecdotal evidence clearly labeled.",
    requiredEvidence: [
      "multiple practitioner signals",
      "representative tools or products",
      "which workflow stages are being automated",
      "which signals or feedback loops people use to judge what is working",
      "date and context",
      "whether claims are anecdotal",
      "whether contradicted by primary sources"
    ],
    helpfulEvidence: [
      "independent or marketplace review signal",
      "maintainer comments",
      "operational metrics or experimentation habits",
      "repeat issue patterns",
      "technical blog analysis",
      "official docs for contradiction checks",
      "news context"
    ],
    suggestedSourceFamilies: [
      "community_discussion",
      "github_issues_discussions",
      "technical_blogs",
      "industry_news",
      "official_provider_docs"
    ],
    commonFailureModes: [
      "treating anecdotes as verified facts",
      "ignoring dates",
      "overweighting a single viral thread",
      "missing primary-source contradictions",
      "blending opinion with evidence"
    ],
    completionSignals: [
      "multiple signals are collected",
      "representative tools or products are named",
      "workflow stages covered by those tools are clear",
      "feedback loop or evaluation criteria are clear",
      "dates and contexts are recorded",
      "anecdotal status is explicit",
      "primary-source contradictions are checked"
    ],
    avoidClaimingWithoutEvidence: [
      "broad adoption",
      "hidden product limitation",
      "community consensus",
      "production reliability"
    ]
  }
];
