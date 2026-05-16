export const BROWSER_TOOL_MESSAGE_TYPE = "knowledgeSidebar.browserTool.execute";

export const BROWSER_TOOL_PLAN_VERSION = 1;

export const browserToolNames = [
  "browser_search",
  "browser_open_tab",
  "browser_extract_page",
  "browser_wait_for_page_ready",
  "browser_navigate_tab",
  "browser_close_tab"
] as const;

export type BrowserToolName = (typeof browserToolNames)[number];

export type BrowserSearchInput = {
  query: string;
};

export type BrowserSearchResultCandidate = {
  title: string;
  url: string;
  snippet?: string;
  rank: number;
  domain?: string;
  sourceFamily?: string;
  trustType?: string;
  freshnessNeed?: string;
  sourceClassification?: SourceCandidateClassification;
  selectionScore?: number;
  selectionRank?: number;
  matchingSourceFamilies?: string[];
  selectedForExtraction?: boolean;
};

export type PageContentType =
  | "article"
  | "docs"
  | "forum"
  | "marketing"
  | "search"
  | "login"
  | "blank"
  | "unknown";

export type ExtractionConfidence = "high" | "medium" | "low";

export type PageHeading = {
  level: number;
  text: string;
};

export type PageSectionCandidate = {
  index: number;
  heading?: string;
  selectorHint?: string;
  textChars: number;
  preview: string;
};

export type PageStructure = {
  title?: string;
  url?: string;
  finalUrl?: string;
  readyState?: string;
  textChars?: number;
  headings: PageHeading[];
  sectionCandidates: PageSectionCandidate[];
  links: Array<{ text: string; url: string }>;
  detectedBlockers: string[];
  contentType: PageContentType;
  extractionConfidence: ExtractionConfidence;
};

export type PageMetadata = {
  canonicalUrl?: string;
  title?: string;
  description?: string;
  publishedDate?: string;
  modifiedDate?: string;
  author?: string;
  siteName?: string;
  ogType?: string;
};

export type SourceCandidateType =
  | "official_product"
  | "official_docs"
  | "documentation"
  | "vendor_comparison"
  | "vendor_blog"
  | "independent_comparison"
  | "independent_review"
  | "community_discussion"
  | "technical_blog"
  | "news"
  | "marketplace_review"
  | "github"
  | "unknown";

export type SourceCandidateClassification = {
  sourceType: SourceCandidateType;
  sourceFamily?: string;
  confidence: ExtractionConfidence;
  reason: string;
};

export type RelevantSection = {
  heading?: string;
  matchedTerms: string[];
  text: string;
  textChars: number;
};

export type BrowserToolEvidenceStage =
  | "selection"
  | "search"
  | "open"
  | "navigate"
  | "ready"
  | "extract"
  | "close"
  | "other";

export type ResearchPass = "first" | "second";

export type BrowserOpenTabInput = {
  url: string;
  active?: boolean;
};

export type BrowserPageReadinessOptions = {
  timeoutMs?: number;
  minTextChars?: number;
  stableMs?: number;
};

export type BrowserExtractPageInput = {
  target?: "active_tab";
  tabId?: number;
  maxChars?: number;
  targetTerms?: string[];
  readiness?: BrowserPageReadinessOptions;
};

export type BrowserWaitForPageReadyInput = BrowserPageReadinessOptions & {
  tabId?: number;
};

export type BrowserNavigateTabInput = {
  tabId: number;
  url: string;
};

export type BrowserCloseTabInput = {
  tabId: number;
};

export type BrowserToolCall =
  | {
      id: string;
      name: "browser_search";
      input: BrowserSearchInput;
    }
  | {
      id: string;
      name: "browser_open_tab";
      input: BrowserOpenTabInput;
    }
  | {
      id: string;
      name: "browser_extract_page";
      input: BrowserExtractPageInput;
    }
  | {
      id: string;
      name: "browser_wait_for_page_ready";
      input: BrowserWaitForPageReadyInput;
    }
  | {
      id: string;
      name: "browser_navigate_tab";
      input: BrowserNavigateTabInput;
    }
  | {
      id: string;
      name: "browser_close_tab";
      input: BrowserCloseTabInput;
    };

export type BrowserToolPlan = {
  version: typeof BROWSER_TOOL_PLAN_VERSION;
  reason?: string;
  calls: BrowserToolCall[];
};

export type BrowserToolEvidence = {
  callId: string;
  toolName: BrowserToolName;
  ok: boolean;
  summary: string;
  researchPass?: ResearchPass;
  originSearchQuery?: string;
  selectedUrl?: string;
  finalUrl?: string;
  sourceFamily?: string;
  trustType?: string;
  freshnessNeed?: string;
  candidateIndex?: number;
  stage?: BrowserToolEvidenceStage;
  errorCode?: string;
  searchQuery?: string;
  searchResults?: BrowserSearchResultCandidate[];
  tabId?: number;
  url?: string;
  title?: string;
  text?: string;
  pageStructure?: PageStructure;
  matchedSections?: RelevantSection[];
  fallbackUsed?: boolean;
  extractionConfidence?: ExtractionConfidence;
  metadata?: PageMetadata;
  sourceClassification?: SourceCandidateClassification;
  contentType?: PageContentType;
  detectedBlockers?: string[];
  error?: string;
  executeScriptOk?: boolean;
  extractReturned?: boolean;
  readyState?: string;
  textChars?: number;
  waitedMs?: number;
  minTextChars?: number;
  timeoutMs?: number;
  stableMs?: number;
  reason?: string;
};

export type BrowserToolRuntimeRequest = {
  type: typeof BROWSER_TOOL_MESSAGE_TYPE;
  call: BrowserToolCall;
};

export type BrowserToolRuntimeResponse =
  | {
      ok: true;
      evidence: BrowserToolEvidence;
    }
  | {
      ok: false;
      error: string;
    };

export type BrowserToolTransport = (call: BrowserToolCall) => Promise<BrowserToolEvidence>;
