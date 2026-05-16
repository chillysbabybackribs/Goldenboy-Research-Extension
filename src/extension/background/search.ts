export type SearchResultCandidate = {
  title: string;
  url: string;
  snippet?: string;
  rank: number;
};

export async function fetchGoogleSearchResults(query: string, maxResults: number): Promise<SearchResultCandidate[]> {
  const searchUrl = buildGoogleSearchUrl(query, maxResults);
  const response = await fetch(searchUrl, {
    credentials: "omit",
    headers: {
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9"
    }
  });

  if (!response.ok) {
    throw new Error(`Google search returned HTTP ${response.status}.`);
  }

  return parseGoogleSearchResultsHtml(await response.text(), searchUrl, maxResults);
}

export function buildGoogleSearchUrl(query: string, maxResults: number): string {
  const url = new URL("https://www.google.com/search");
  url.searchParams.set("q", query.trim());
  url.searchParams.set("num", String(Math.min(Math.max(maxResults, 1), 20)));
  url.searchParams.set("hl", "en");
  url.searchParams.set("pws", "0");
  return url.toString();
}

export function parseGoogleSearchResultsHtml(html: string, baseUrl: string, maxResults: number): SearchResultCandidate[] {
  const seen = new Set<string>();
  const candidates: SearchResultCandidate[] = [];
  const anchorPattern = /<a\b(?=[^>]*\bhref\s*=)([^>]*)>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;

  while ((match = anchorPattern.exec(html)) && candidates.length < maxResults) {
    const attrs = match[1] ?? "";
    const body = match[2] ?? "";
    const rawHref = extractHtmlAttribute(attrs, "href");
    const resolvedUrl = normalizeRawSearchResultUrl(rawHref, baseUrl);

    if (!resolvedUrl || seen.has(resolvedUrl)) {
      continue;
    }

    const title = extractSearchResultTitle(body);
    if (!title || isLowValueSearchTitle(title)) {
      continue;
    }

    candidates.push({
      title,
      url: resolvedUrl,
      snippet: extractNearbySearchSnippet(html, anchorPattern.lastIndex),
      rank: candidates.length + 1
    });
    seen.add(resolvedUrl);
  }

  return candidates;
}

export function extractSearchResults(maxResults: number): SearchResultCandidate[] {
  const seen = new Set<string>();
  const candidates: SearchResultCandidate[] = [];

  function normalizeText(text: string): string {
    return text.replace(/\s+/g, " ").trim();
  }

  function normalizeRawUrl(rawUrl: string | null): string | null {
    if (!rawUrl) {
      return null;
    }

    const trimmed = rawUrl.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) {
      return null;
    }

    if (trimmed.startsWith("/url?")) {
      try {
        const redirectUrl = new URL(trimmed, location.href);
        return normalizeRawUrl(redirectUrl.searchParams.get("q") ?? redirectUrl.searchParams.get("url"));
      } catch {
        return null;
      }
    }

    const normalized = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;

    try {
      const parsed = new URL(normalized, location.href);
      const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
      const path = parsed.pathname.toLowerCase();
      if (!/^https?:$/i.test(parsed.protocol)) {
        return null;
      }
      if (host === "google.com" || host === "search.google.com") {
        return null;
      }
      if (host === "support.google.com" && (path === "/websearch" || path.startsWith("/websearch/"))) {
        return null;
      }
      if (host === "bing.com" && (path === "/search" || path.startsWith("/ck/"))) {
        return null;
      }
      if (host === "duckduckgo.com" && (path === "/" || path === "/html/") && parsed.searchParams.has("q")) {
        return null;
      }
      if (host === "search.yahoo.com" && path.startsWith("/search")) {
        return null;
      }

      const canonicalPath = parsed.pathname.endsWith("/") ? parsed.pathname.slice(0, -1) : parsed.pathname;
      return `${parsed.protocol}//${host}${canonicalPath}${parsed.search}`;
    } catch {
      return null;
    }
  }

  function extractSnippet(container: Element | null): string | undefined {
    if (!container) {
      return undefined;
    }

    const snippetSelectors = [
      "div.VwiC3b",
      "span.aCOpRe",
      "div.IsZvec",
      "div[data-sncf]",
      "div[role='text']"
    ];

    for (const selector of snippetSelectors) {
      const text = container.querySelector(selector)?.textContent?.trim();
      if (text) {
        return normalizeText(text).slice(0, 300);
      }
    }

    const paragraph = container.querySelector("p")?.textContent?.trim();
    return paragraph ? normalizeText(paragraph).slice(0, 300) : undefined;
  }

  function isLowValueSearchTitleText(title: string): boolean {
    return /^(cached|similar|translate this page|view all|images|videos|news|maps|shopping|google search help)$/i.test(title.trim());
  }

  const roots = [
    "#search #rso .g",
    "#rso .g",
    "#search .tF2Cxc",
    "#search .MjjYud",
    "#search [data-hveid] .yuRUbf",
    "#search article"
  ].flatMap((selector) => Array.from(document.querySelectorAll(selector)));

  for (const root of roots) {
    const heading = root.querySelector("h3");
    const link = heading?.closest("a[href]") ?? root.querySelector("a[href]");
    if (!(link instanceof HTMLAnchorElement) || !heading) {
      continue;
    }

    const resolvedUrl = normalizeRawUrl(link.getAttribute("href"));
    if (!resolvedUrl || seen.has(resolvedUrl)) {
      continue;
    }

    const title = normalizeText(heading.textContent ?? "");
    if (!title || isLowValueSearchTitleText(title)) {
      continue;
    }

    candidatesPush({
      title,
      url: resolvedUrl,
      snippet: extractSnippet(root),
      rank: seen.size + 1
    });

    if (seen.size >= maxResults) {
      break;
    }
  }

  function candidatesPush(candidate: SearchResultCandidate) {
    seen.add(candidate.url);
    candidates.push(candidate);
  }

  return candidates;
}

function extractHtmlAttribute(attrs: string, name: string): string | null {
  const pattern = new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const match = attrs.match(pattern);
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? null;
}

function normalizeRawSearchResultUrl(rawUrl: string | null, baseUrl: string): string | null {
  if (!rawUrl) {
    return null;
  }

  const trimmed = decodeHtmlEntities(rawUrl).trim();
  if (trimmed.length === 0 || trimmed.startsWith("#")) {
    return null;
  }

  const normalized = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;

  try {
    const parsed = new URL(normalized, baseUrl);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();

    if ((host === "google.com" || host === "search.google.com") && parsed.pathname === "/url") {
      const directUrl = parsed.searchParams.get("q") ?? parsed.searchParams.get("url");
      return normalizeRawSearchResultUrl(directUrl, baseUrl);
    }

    if (!/^https?:$/i.test(parsed.protocol) || isSearchEngineOrGoogleUtilityUrl(parsed)) {
      return null;
    }

    const path = parsed.pathname.endsWith("/") ? parsed.pathname.slice(0, -1) : parsed.pathname;
    return `${parsed.protocol}//${host}${path}${parsed.search}`;
  } catch {
    return null;
  }
}

function isSearchEngineOrGoogleUtilityUrl(parsed: URL): boolean {
  const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
  const path = parsed.pathname.toLowerCase();

  if (host === "google.com" || host === "search.google.com") {
    return true;
  }

  if (host === "support.google.com" && (path === "/websearch" || path.startsWith("/websearch/"))) {
    return true;
  }

  if (host === "bing.com" && (path === "/search" || path.startsWith("/ck/"))) {
    return true;
  }

  if (host === "duckduckgo.com" && (path === "/" || path === "/html/") && parsed.searchParams.has("q")) {
    return true;
  }

  return host === "search.yahoo.com" && path.startsWith("/search");
}

function extractSearchResultTitle(anchorBody: string): string | undefined {
  const heading = anchorBody.match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i)?.[1];
  if (!heading) {
    return undefined;
  }

  const title = cleanHtmlText(heading);
  return title.length > 0 ? title : undefined;
}

function extractNearbySearchSnippet(html: string, startIndex: number): string | undefined {
  const nearbyHtml = html.slice(startIndex, startIndex + 1200).split(/<a\b/i)[0] ?? "";
  const text = cleanHtmlText(nearbyHtml);
  if (text.length < 8 || isLowValueSearchTitle(text)) {
    return undefined;
  }

  return text.slice(0, 300);
}

function cleanHtmlText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim();
}

function decodeHtmlEntities(value: string): string {
  const namedEntities: Record<string, string> = {
    amp: "&",
    apos: "'",
    gt: ">",
    lt: "<",
    nbsp: " ",
    quot: "\""
  };

  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
    const normalized = code.toLowerCase();
    if (normalized.startsWith("#x")) {
      return String.fromCodePoint(Number.parseInt(normalized.slice(2), 16));
    }

    if (normalized.startsWith("#")) {
      return String.fromCodePoint(Number.parseInt(normalized.slice(1), 10));
    }

    return namedEntities[normalized] ?? entity;
  });
}

function isLowValueSearchTitle(title: string): boolean {
  return /^(cached|similar|translate this page|view all|images|videos|news|maps|shopping)$/i.test(title.trim());
}

export function normalizeCandidateDomain(rawUrl: string): string | undefined {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "");
  } catch {
    return undefined;
  }
}

export function isSafeSearchResultUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return /^https?:$/.test(parsed.protocol);
  } catch {
    return false;
  }
}
