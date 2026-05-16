import type {
  ExtractionConfidence,
  PageContentType,
  PageMetadata,
  SourceCandidateClassification,
  SourceCandidateType
} from "./types";

export type ClassifySourceCandidateInput = {
  title?: string;
  url: string;
  snippet?: string;
  metadata?: PageMetadata;
  sourceFamily?: string;
  contentType?: PageContentType;
};

const marketplaceReviewDomains = new Set(["g2.com", "capterra.com", "producthunt.com", "trustpilot.com"]);
const communityDomains = new Set([
  "reddit.com",
  "news.ycombinator.com",
  "stackoverflow.com",
  "stackexchange.com",
  "community.openai.com",
  "forum.cursor.com",
  "forum.anthropic.com"
]);
const newsDomains = new Set([
  "techcrunch.com",
  "theverge.com",
  "venturebeat.com",
  "the-decoder.com",
  "wired.com",
  "arstechnica.com"
]);
const officialDocsSourceFamilies = new Set(["official_provider_docs", "browser_platform_docs"]);
const vendorLikeSourceFamilies = new Set([
  "official_provider_docs",
  "official_pricing",
  "release_notes",
  "model_cards",
  "browser_platform_docs",
  "open_source_model_hubs",
  "ai_infrastructure"
]);

export function classifySourceCandidate(input: ClassifySourceCandidateInput): SourceCandidateClassification {
  const parsed = parseHttpUrl(input.url);
  const domain = parsed?.hostname.replace(/^www\./i, "").toLowerCase() ?? "";
  const path = parsed?.pathname.toLowerCase() ?? "";
  const title = normalizeText(input.metadata?.title ?? input.title ?? "");
  const haystack = normalizeText(
    [input.title, input.snippet, input.metadata?.title, input.metadata?.description, input.metadata?.siteName, input.url]
      .filter(Boolean)
      .join(" ")
  ).toLowerCase();
  const sourceFamily = normalizeOptional(input.sourceFamily);
  const contentType = input.contentType;
  const ogType = input.metadata?.ogType;

  if (!parsed) {
    return build("unknown", sourceFamily, "low", "URL could not be parsed as an HTTP(S) source.");
  }

  if (domain === "github.com" || domain.endsWith(".github.com")) {
    return build("github", sourceFamily, "high", "GitHub domain.");
  }

  if (isCommunitySource(domain, input.contentType, sourceFamily)) {
    return build("community_discussion", sourceFamily, "high", "Community or forum source.");
  }

  if (isMarketplaceReviewSource(domain)) {
    return build("marketplace_review", sourceFamily, "high", "Marketplace or review platform domain.");
  }

  const comparisonSignal = hasComparisonSignal(haystack, path);
  const reviewSignal = hasReviewSignal(haystack);
  const documentationSignal = hasDocumentationSignal(domain, path, sourceFamily, contentType, haystack);
  const blogSignal = hasBlogSignal(domain, path, ogType);
  const listicleSignal = hasListicleSignal(haystack, path);
  const technicalSignal = hasTechnicalSignal(domain, path, sourceFamily, ogType, haystack);
  const vendorSignal = isVendorLikeSource(domain, sourceFamily, contentType, path);

  if (comparisonSignal) {
    return vendorSignal
      ? build(
          "vendor_comparison",
          sourceFamily,
          confidenceForTitleMatch(title, haystack),
          "Comparison or alternatives language on a vendor/product source."
        )
      : build(
          "independent_comparison",
          sourceFamily,
          confidenceForTitleMatch(title, haystack),
          "Comparison or alternatives language on a non-vendor article or review source."
        );
  }

  if (isNewsSource(domain, ogType, sourceFamily, haystack)) {
    return build("news", sourceFamily, confidenceForKnownDomain(domain, newsDomains), "News domain, news source family, or article metadata.");
  }

  if (documentationSignal) {
    return isOfficialDocsSource(domain, sourceFamily, contentType, haystack)
      ? build(
          "official_docs",
          sourceFamily,
          sourceFamily && officialDocsSourceFamilies.has(sourceFamily) ? "high" : "medium",
          "Official docs/reference/help page."
        )
      : build("documentation", sourceFamily, "medium", "Docs/reference/help page without strong official-doc signal.");
  }

  if (reviewSignal) {
    if (vendorSignal) {
      return build("vendor_blog", sourceFamily, "medium", "Vendor/product article with review or listicle language; not documentation.");
    }

    return build("independent_review", sourceFamily, "medium", "Review language without a marketplace-review domain.");
  }

  if (vendorSignal && (blogSignal || listicleSignal || ogType === "article")) {
    return build(
      "vendor_blog",
      sourceFamily,
      listicleSignal ? "high" : "medium",
      "Vendor/product blog, guide, or listicle signal; not documentation."
    );
  }

  if (technicalSignal) {
    return build("technical_blog", sourceFamily, sourceFamily === "technical_blogs" ? "high" : "medium", "Blog or technical analysis signal.");
  }

  if (isOfficialProductSource(path, sourceFamily, contentType)) {
    return build("official_product", sourceFamily, sourceFamily ? "high" : "medium", "Official product, pricing, model, or marketing page signal.");
  }

  return build("unknown", sourceFamily, "low", "No conservative source classification matched.");
}

function build(
  sourceType: SourceCandidateType,
  sourceFamily: string | undefined,
  confidence: ExtractionConfidence,
  reason: string
): SourceCandidateClassification {
  return {
    sourceType,
    sourceFamily,
    confidence,
    reason
  };
}

function parseHttpUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    return /^https?:$/i.test(parsed.protocol) ? parsed : null;
  } catch {
    return null;
  }
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function normalizeOptional(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized ? normalized : undefined;
}

function isCommunitySource(domain: string, contentType: PageContentType | undefined, sourceFamily: string | undefined): boolean {
  return (
    contentType === "forum" ||
    sourceFamily === "community_discussion" ||
    [...communityDomains].some((knownDomain) => domain === knownDomain || domain.endsWith(`.${knownDomain}`)) ||
    /^discuss\.|^forum\.|^community\./.test(domain)
  );
}

function isMarketplaceReviewSource(domain: string): boolean {
  return [...marketplaceReviewDomains].some((knownDomain) => domain === knownDomain || domain.endsWith(`.${knownDomain}`));
}

function hasComparisonSignal(haystack: string, path: string): boolean {
  return (
    /\b(vs\.?|versus|alternatives?|compare|comparison|competitors?)\b/i.test(haystack) ||
    /\/(alternatives?|compare|comparison|competitors?|vs)(\/|-|$)/i.test(path)
  );
}

function hasReviewSignal(haystack: string): boolean {
  return /\b(review|hands-on|tested|benchmark|pros and cons|ratings?)\b/i.test(haystack);
}

function isNewsSource(
  domain: string,
  ogType: string | undefined,
  sourceFamily: string | undefined,
  haystack: string
): boolean {
  return (
    sourceFamily === "industry_news" ||
    [...newsDomains].some((knownDomain) => domain === knownDomain || domain.endsWith(`.${knownDomain}`)) ||
    (ogType === "article" && /\b(news|announc|launch|reported|report)\b/i.test(haystack))
  );
}

function hasDocumentationSignal(
  domain: string,
  path: string,
  sourceFamily: string | undefined,
  contentType: PageContentType | undefined,
  haystack: string
): boolean {
  return (
    contentType === "docs" ||
    officialDocsSourceFamilies.has(sourceFamily ?? "") ||
    /\b(documentation|api reference|developer docs|sdk reference|reference manual|help center|knowledge base|developer reference)\b/i.test(haystack) ||
    /^docs\.|^developer\.|^developers\./.test(domain) ||
    /\/(docs|documentation|api-reference|reference|guides?|quickstart|help|kb|knowledge-base)(\/|$)/i.test(path)
  );
}

function isOfficialDocsSource(
  domain: string,
  sourceFamily: string | undefined,
  contentType: PageContentType | undefined,
  haystack: string
): boolean {
  return (
    officialDocsSourceFamilies.has(sourceFamily ?? "") ||
    /^docs\.|^developer\.|^developers\./.test(domain) ||
    (contentType === "docs" && /^docs\.|^developer\.|^developers\./.test(domain)) ||
    (contentType === "docs" && /\b(documentation|api reference|developer docs|sdk reference)\b/i.test(haystack))
  );
}

function hasTechnicalSignal(
  domain: string,
  path: string,
  sourceFamily: string | undefined,
  ogType: string | undefined,
  haystack: string
): boolean {
  return (
    sourceFamily === "technical_blogs" ||
    /^blog\.|\.blog\./.test(domain) ||
    /\/blog\//i.test(path) ||
    (ogType === "article" && /\b(technical|engineering|implementation|architecture|deep dive|analysis|walkthrough)\b/i.test(haystack))
  );
}

function hasBlogSignal(domain: string, path: string, ogType: string | undefined): boolean {
  return /^blog\.|\.blog\./.test(domain) || /\/(blog|articles?|stories|resources?|learn)(\/|$)/i.test(path) || ogType === "article";
}

function hasListicleSignal(haystack: string, path: string): boolean {
  return (
    /\b(best|top)\s+(\d+\s+)?(ai\s+)?(tool|tools|platform|platforms|software|apps?|services?|alternatives?)\b/i.test(
      haystack
    ) || /\/(best|top)-/i.test(path)
  );
}

function isVendorLikeSource(
  domain: string,
  sourceFamily: string | undefined,
  contentType: PageContentType | undefined,
  path: string,
): boolean {
  return (
    contentType === "marketing" ||
    vendorLikeSourceFamilies.has(sourceFamily ?? "") ||
    /\b(vendor|product|pricing|solution|platform)\b/i.test(domain) ||
    /\/(pricing|products?|solutions?|models?|changelog|releases?|enterprise|platform)(\/|$)/i.test(path)
  );
}

function isOfficialProductSource(
  path: string,
  sourceFamily: string | undefined,
  contentType: PageContentType | undefined
): boolean {
  return (
    contentType === "marketing" ||
    sourceFamily === "official_pricing" ||
    sourceFamily === "model_cards" ||
    sourceFamily === "release_notes" ||
    /\/(pricing|products?|models?|changelog|releases?|enterprise|platform)(\/|$)/i.test(path)
  );
}

function confidenceForTitleMatch(title: string, haystack: string): ExtractionConfidence {
  return /\b(vs\.?|versus|alternatives?|comparison|competitors?)\b/i.test(title)
    ? "high"
    : /\b(vs\.?|versus|alternatives?|comparison|competitors?)\b/i.test(haystack)
      ? "medium"
      : "low";
}

function confidenceForKnownDomain(domain: string, knownDomains: Set<string>): ExtractionConfidence {
  return [...knownDomains].some((knownDomain) => domain === knownDomain || domain.endsWith(`.${knownDomain}`))
    ? "high"
    : "medium";
}
