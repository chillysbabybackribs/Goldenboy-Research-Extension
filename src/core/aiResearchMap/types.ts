export type SourceFamilyId =
  | "official_provider_docs"
  | "official_pricing"
  | "release_notes"
  | "model_cards"
  | "independent_benchmarks"
  | "agent_benchmarks"
  | "research_papers"
  | "github_repos"
  | "github_issues_discussions"
  | "browser_platform_docs"
  | "open_source_model_hubs"
  | "ai_infrastructure"
  | "technical_blogs"
  | "community_discussion"
  | "industry_news";

export type TrustType =
  | "primary"
  | "independent_measurement"
  | "implementation_reality"
  | "expert_analysis"
  | "community_signal"
  | "news_context";

export type FreshnessNeed = "very_high" | "high" | "medium" | "low";

export type SourceFamily = {
  id: SourceFamilyId;
  label: string;
  description: string;
  trustType: TrustType;
  freshnessNeed: FreshnessNeed;
  usefulFor: string[];
  notGoodFor: string[];
  exampleDomains: string[];
  queryHints: string[];
  caveats: string[];
  wowValue?: string;
};

export type ResearchProcessId =
  | "model_comparison"
  | "pricing_and_billing"
  | "release_status"
  | "api_capability"
  | "browser_ai_capability"
  | "agent_tooling"
  | "coding_agent_evaluation"
  | "open_source_local_model"
  | "implementation_debugging"
  | "ai_infrastructure_selection"
  | "research_paper_context"
  | "field_intelligence";

export type ResearchProcess = {
  id: ResearchProcessId;
  label: string;
  description: string;
  requiredEvidence: string[];
  helpfulEvidence: string[];
  suggestedSourceFamilies: SourceFamilyId[];
  commonFailureModes: string[];
  completionSignals: string[];
  avoidClaimingWithoutEvidence: string[];
};
