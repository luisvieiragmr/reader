import { DOMParser, parseHTML } from "linkedom";
import {
  isKnownAggregatorHost,
  KNOWN_AGGREGATOR_HOSTS,
  normalizeSourceUrl,
  type SourceKind,
  type SourceLink,
} from "./settings";
import { cleanDisplayText, decodeHtmlEntities } from "./text-clean";

const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_FEED_MAX_AGE_DAYS = 14;

export { isKnownAggregatorHost, KNOWN_AGGREGATOR_HOSTS };

const FEED_MIME_PRIORITY: Record<string, number> = {
  "application/rss+xml": 1,
  "application/atom+xml": 1,
  "application/feed+json": 1,
  "application/rdf+xml": 2,
  "application/json": 3,
  "application/xml": 3,
  "text/xml": 3,
};

const NON_CONTENT_HOSTS = new Set([
  "archive.org",
  "web.archive.org",
  "ghostarchive.org",
  "hn.algolia.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com",
]);

const CHROME_ANCESTOR_TAGS = new Set(["NAV", "HEADER", "FOOTER", "ASIDE"]);

export type FeedFormat = "rss" | "atom" | "json";

export type FeedCandidate = {
  url: string;
  title: string;
  excerpt?: string;
  publishedAt?: number;
  host: string;
  sourceUrl: string;
};

export type ParsedFeed = {
  format: FeedFormat;
  items: FeedCandidate[];
};

export type SourceFetchUpdate = {
  url: string;
  kind: SourceKind;
  feedUrl?: string | null;
  lastFetchedAt: number;
  lastError?: string;
  itemCount: number;
};

export type PollSourceFeedsArgs = {
  sources: SourceLink[];
  fetcher?: (url: string) => Promise<Response>;
  now?: number;
  maxAgeDays?: number;
  concurrency?: number;
};

export type PollSourceFeedsResult = {
  items: FeedCandidate[];
  sourceUpdates: SourceFetchUpdate[];
  feedlessSources: SourceLink[];
};

export function parseFeedDocument(
  content: string,
  sourceUrl: string,
  feedUrl?: string,
): ParsedFeed | null {
  const trimmed = content.replace(/^\uFEFF/, "").trim();
  if (!trimmed) {
    return null;
  }

  const baseUrl = feedUrl ?? sourceUrl;
  const sourceHost = hostFromUrl(sourceUrl);

  if (trimmed.startsWith("{")) {
    return parseJsonFeed(trimmed, sourceUrl, baseUrl, sourceHost);
  }

  if (!looksLikeXmlFeed(trimmed)) {
    return null;
  }

  return parseXmlFeed(trimmed, sourceUrl, baseUrl);
}

export function parseFeed(
  content: string,
  sourceUrl: string,
  feedUrl?: string,
): FeedCandidate[] {
  return parseFeedDocument(content, sourceUrl, feedUrl)?.items ?? [];
}

export function discoverFeedLinks(html: string, baseUrl: string): string[] {
  if (!html || !/<link\b/i.test(html)) {
    return [];
  }

  const { document } = parseHTML(html);
  const scored: Array<{ url: string; priority: number }> = [];
  const seen = new Set<string>();

  for (const el of Array.from(document.querySelectorAll("link[href]"))) {
    const rel = (el.getAttribute("rel") ?? "")
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (!rel.includes("alternate")) {
      continue;
    }

    const rawType = (el.getAttribute("type") ?? "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    const priority = FEED_MIME_PRIORITY[rawType];
    if (priority === undefined) {
      continue;
    }

    const rawHref = (el.getAttribute("href") ?? "").trim();
    if (!rawHref || /\.opml(?:$|[?#])/i.test(rawHref)) {
      continue;
    }

    // Avoid oEmbed / generic JSON/XML endpoints that are not feeds.
    if (priority === 3) {
      if (/oembed/i.test(rawHref)) {
        continue;
      }
      if (!/(?:rss|atom|feed|json)/i.test(rawHref)) {
        continue;
      }
    }

    const resolved = resolveNormalizedUrl(rawHref, baseUrl);
    if (!resolved || seen.has(resolved.url)) {
      continue;
    }
    seen.add(resolved.url);
    scored.push({ url: resolved.url, priority });
  }

  scored.sort((a, b) => a.priority - b.priority);
  return scored.map((entry) => entry.url);
}

export function discoverFeedUrl(html: string, baseUrl: string): string | undefined {
  return discoverFeedLinks(html, baseUrl)[0];
}

export function classifySource(args: {
  url: string;
  host?: string;
  html?: string;
  content?: string;
  links?: string[];
}): SourceKind {
  const host = bareHost(args.host ?? hostFromUrl(args.url));
  if (host && isKnownAggregatorHost(host)) {
    return "aggregator";
  }
  if (args.content && parseFeedDocument(args.content, args.url)) {
    return "feed";
  }

  const extractedLinks = args.links ?? (args.html ? extractMainPageLinks(args.html, args.url) : []);
  if (extractedLinks.length >= 5) {
    let externalCount = 0;
    let totalCount = 0;
    const externalHosts = new Set<string>();
    const seenUrls = new Set<string>();

    for (const rawLink of extractedLinks) {
      const normalized = resolveNormalizedUrl(rawLink, args.url);
      if (!normalized || NON_CONTENT_HOSTS.has(normalized.host)) {
        continue;
      }
      if (seenUrls.has(normalized.url)) {
        continue;
      }
      seenUrls.add(normalized.url);
      totalCount += 1;
      if (normalized.host !== host) {
        externalCount += 1;
        externalHosts.add(normalized.host);
      }
    }

    if (
      totalCount >= 5 &&
      externalCount / totalCount >= 0.6 &&
      externalHosts.size >= 3
    ) {
      return "aggregator";
    }
  }

  return "publication";
}

export async function pollSourceFeeds(
  args: PollSourceFeedsArgs,
): Promise<PollSourceFeedsResult> {
  const now = args.now ?? Date.now();
  const maxAgeDays = args.maxAgeDays ?? DEFAULT_FEED_MAX_AGE_DAYS;
  const cutoff = now - maxAgeDays * DAY_MS;
  const sources = args.sources;

  if (sources.length === 0) {
    return { items: [], sourceUpdates: [], feedlessSources: [] };
  }

  const fetcher =
    args.fetcher ??
    (await import("../src/lib/fetch-public-article")).fetchPublicArticle;

  const perSourceItems: FeedCandidate[][] = new Array(sources.length);
  const sourceUpdates: SourceFetchUpdate[] = new Array(sources.length);
  const feedlessFlags: boolean[] = new Array(sources.length).fill(false);
  const updatedKinds: Array<SourceKind | undefined> = new Array(sources.length);

  let cursor = 0;
  const concurrency = Math.max(
    1,
    Math.min(args.concurrency ?? 4, sources.length),
  );

  async function worker() {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= sources.length) {
        return;
      }

      const source = sources[index];
      const result = await pollSingleSource(source, fetcher, now, cutoff);
      perSourceItems[index] = result.items;
      sourceUpdates[index] = result.update;
      feedlessFlags[index] = result.feedless;
      updatedKinds[index] = result.update.kind;
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const items: FeedCandidate[] = [];
  const seen = new Set<string>();
  for (const batch of perSourceItems) {
    for (const item of batch ?? []) {
      if (seen.has(item.url)) {
        continue;
      }
      seen.add(item.url);
      items.push(item);
    }
  }

  const feedlessSources: SourceLink[] = [];
  for (let i = 0; i < sources.length; i += 1) {
    if (feedlessFlags[i]) {
      const kind = updatedKinds[i] ?? sources[i].kind;
      feedlessSources.push({
        ...sources[i],
        ...(kind ? { kind } : {}),
      });
    }
  }

  return { items, sourceUpdates, feedlessSources };
}

async function pollSingleSource(
  source: SourceLink,
  fetcher: (url: string) => Promise<Response>,
  now: number,
  cutoff: number,
): Promise<{
  items: FeedCandidate[];
  update: SourceFetchUpdate;
  feedless: boolean;
}> {
  const defaultKind: SourceKind =
    source.kind ??
    (isKnownAggregatorHost(source.host) ? "aggregator" : "publication");

  const hasSeparateCachedFeed = Boolean(
    source.feedUrl && source.feedUrl !== source.url,
  );
  const primaryUrl = source.feedUrl ?? source.url;

  try {
    let primaryResponse: Response | null = null;
    let primaryError: unknown = null;
    try {
      primaryResponse = await fetcher(primaryUrl);
    } catch (error) {
      primaryError = error;
    }

    if (!primaryResponse || !primaryResponse.ok) {
      // If a cached feedUrl failed (HTTP error or thrown error), fall back to the
      // source homepage once to re-discover or clear the dead feedUrl.
      if (hasSeparateCachedFeed) {
        return await pollHomepageForFeed(
          source,
          fetcher,
          now,
          cutoff,
          defaultKind,
        );
      }
      const lastError = primaryResponse
        ? `HTTP ${primaryResponse.status}`
        : primaryError instanceof Error
          ? primaryError.message
          : "Failed to fetch source";
      return {
        items: [],
        update: {
          url: source.url,
          kind: defaultKind,
          ...(source.feedUrl ? { feedUrl: source.feedUrl } : {}),
          lastFetchedAt: now,
          lastError,
          itemCount: 0,
        },
        feedless: true,
      };
    }

    const body = await primaryResponse.text();
    const parsed = parseFeedDocument(body, source.url, primaryUrl);
    if (parsed) {
      const recent = filterRecentItems(parsed.items, cutoff);
      const kind: SourceKind = isKnownAggregatorHost(source.host)
        ? "aggregator"
        : primaryUrl === source.url && !source.kind
          ? "feed"
          : source.kind ?? "publication";
      return {
        items: recent,
        update: {
          url: source.url,
          kind,
          feedUrl: primaryUrl,
          lastFetchedAt: now,
          itemCount: recent.length,
        },
        feedless: false,
      };
    }

    // If a cached feedUrl stopped serving a valid feed, re-discover from the homepage.
    if (hasSeparateCachedFeed) {
      return await pollHomepageForFeed(
        source,
        fetcher,
        now,
        cutoff,
        defaultKind,
      );
    }

    // Primary URL was HTML rather than a feed; classify and try to discover a feed.
    return await handleHtmlSource(source, body, fetcher, now, cutoff, false);
  } catch (error) {
    return {
      items: [],
      update: {
        url: source.url,
        kind: defaultKind,
        ...(hasSeparateCachedFeed
          ? { feedUrl: null }
          : source.feedUrl
            ? { feedUrl: source.feedUrl }
            : {}),
        lastFetchedAt: now,
        lastError: error instanceof Error ? error.message : "Failed to fetch source",
        itemCount: 0,
      },
      feedless: true,
    };
  }
}

async function pollHomepageForFeed(
  source: SourceLink,
  fetcher: (url: string) => Promise<Response>,
  now: number,
  cutoff: number,
  defaultKind: SourceKind,
): Promise<{
  items: FeedCandidate[];
  update: SourceFetchUpdate;
  feedless: boolean;
}> {
  let homeResponse: Response;
  try {
    homeResponse = await fetcher(source.url);
  } catch (error) {
    return {
      items: [],
      update: {
        url: source.url,
        kind: defaultKind,
        feedUrl: null,
        lastFetchedAt: now,
        lastError: error instanceof Error ? error.message : "Failed to fetch source",
        itemCount: 0,
      },
      feedless: true,
    };
  }
  if (!homeResponse.ok) {
    return {
      items: [],
      update: {
        url: source.url,
        kind: defaultKind,
        feedUrl: null,
        lastFetchedAt: now,
        lastError: `HTTP ${homeResponse.status}`,
        itemCount: 0,
      },
      feedless: true,
    };
  }
  const html = await homeResponse.text();
  const directFeed = parseFeedDocument(html, source.url, source.url);
  if (directFeed) {
    const recent = filterRecentItems(directFeed.items, cutoff);
    const kind: SourceKind = isKnownAggregatorHost(source.host)
      ? "aggregator"
      : source.kind ?? "feed";
    return {
      items: recent,
      update: {
        url: source.url,
        kind,
        feedUrl: source.url,
        lastFetchedAt: now,
        itemCount: recent.length,
      },
      feedless: false,
    };
  }
  return await handleHtmlSource(source, html, fetcher, now, cutoff, true);
}

async function handleHtmlSource(
  source: SourceLink,
  html: string,
  fetcher: (url: string) => Promise<Response>,
  now: number,
  cutoff: number,
  clearFeedUrl: boolean,
): Promise<{
  items: FeedCandidate[];
  update: SourceFetchUpdate;
  feedless: boolean;
}> {
  const kind = classifySource({
    url: source.url,
    host: source.host,
    html,
  });
  const discoveredFeeds = discoverFeedLinks(html, source.url);

  for (const feedUrl of discoveredFeeds.slice(0, 2)) {
    if (feedUrl === source.url) {
      continue;
    }
    try {
      const feedResponse = await fetcher(feedUrl);
      if (!feedResponse.ok) {
        continue;
      }
      const feedText = await feedResponse.text();
      const parsed = parseFeedDocument(feedText, source.url, feedUrl);
      if (!parsed) {
        continue;
      }
      const recent = filterRecentItems(parsed.items, cutoff);
      return {
        items: recent,
        update: {
          url: source.url,
          kind,
          feedUrl,
          lastFetchedAt: now,
          itemCount: recent.length,
        },
        feedless: false,
      };
    } catch {
      // Try next discovered feed candidate if present.
    }
  }

  if (kind === "aggregator") {
    const htmlItems = filterRecentItems(
      extractAggregatorHtmlItems(html, source.url),
      cutoff,
    );
    if (htmlItems.length >= 3) {
      return {
        items: htmlItems,
        update: {
          url: source.url,
          kind,
          ...(clearFeedUrl ? { feedUrl: null } : {}),
          lastFetchedAt: now,
          itemCount: htmlItems.length,
        },
        feedless: false,
      };
    }
  }

  return {
    items: [],
    update: {
      url: source.url,
      kind,
      ...(clearFeedUrl ? { feedUrl: null } : {}),
      lastFetchedAt: now,
      itemCount: 0,
    },
    feedless: true,
  };
}

function filterRecentItems(
  items: FeedCandidate[],
  cutoff: number,
): FeedCandidate[] {
  return items.filter(
    (item) => item.publishedAt === undefined || item.publishedAt >= cutoff,
  );
}

function looksLikeXmlFeed(content: string): boolean {
  const head = content.slice(0, 2000);
  if (/^\s*<!doctype\s+html\b/i.test(head) || /^\s*<html[\s>]/i.test(head)) {
    return false;
  }
  return /<(?:rss|feed|rdf:rdf)(?:[\s>]|$)/i.test(head);
}

function parseJsonFeed(
  content: string,
  sourceUrl: string,
  baseUrl: string,
  sourceHost: string,
): ParsedFeed | null {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    return null;
  }

  if (!data || typeof data !== "object") {
    return null;
  }
  const record = data as Record<string, unknown>;
  if (!Array.isArray(record.items)) {
    return null;
  }
  const version = typeof record.version === "string" ? record.version : "";
  const isJsonFeed =
    version.includes("jsonfeed.org") || typeof record.title === "string";
  if (!isJsonFeed) {
    return null;
  }

  const preferExternal = isKnownAggregatorHost(sourceHost);
  const items: FeedCandidate[] = [];
  const seen = new Set<string>();

  for (const rawItem of record.items) {
    if (!rawItem || typeof rawItem !== "object") {
      continue;
    }
    const item = rawItem as Record<string, unknown>;
    const rawUrl = preferExternal
      ? stringOrUndefined(item.external_url) ?? stringOrUndefined(item.url)
      : stringOrUndefined(item.url) ?? stringOrUndefined(item.external_url);
    if (!rawUrl) {
      continue;
    }
    const normalized = resolveNormalizedUrl(rawUrl, baseUrl);
    if (!normalized || seen.has(normalized.url)) {
      continue;
    }
    seen.add(normalized.url);

    const rawTitle = stringOrUndefined(item.title);
    const rawExcerpt =
      stringOrUndefined(item.summary) ??
      stringOrUndefined(item.content_text) ??
      stringOrUndefined(item.content_html);
    const excerpt = cleanFeedExcerpt(rawExcerpt);
    const title =
      cleanFeedTitle(rawTitle) ||
      (excerpt ? excerpt.slice(0, 120) : "") ||
      titleFromSlug(normalized.url);

    const publishedAt = parseFeedDate(
      stringOrUndefined(item.date_published) ??
        stringOrUndefined(item.date_modified),
    );

    items.push({
      url: normalized.url,
      host: normalized.host,
      title,
      sourceUrl,
      ...(excerpt ? { excerpt } : {}),
      ...(publishedAt !== undefined ? { publishedAt } : {}),
    });
  }

  return { format: "json", items };
}

type XmlElementLike = {
  tagName: string;
  textContent: string | null;
  children: ArrayLike<XmlElementLike>;
  getAttribute(name: string): string | null;
};

type XmlDocumentLike = {
  documentElement: XmlElementLike | null;
  querySelectorAll(selector: string): ArrayLike<XmlElementLike>;
};

function parseXmlFeed(
  content: string,
  sourceUrl: string,
  baseUrl: string,
): ParsedFeed | null {
  let doc: XmlDocumentLike;
  try {
    doc = new DOMParser().parseFromString(content, "text/xml") as unknown as XmlDocumentLike;
  } catch {
    return null;
  }

  const rootTag = doc.documentElement?.tagName?.toLowerCase() ?? "";
  const isAtom =
    rootTag === "feed" ||
    (rootTag === "" &&
      doc.querySelectorAll("entry").length > 0 &&
      doc.querySelectorAll("item").length === 0);

  if (isAtom) {
    return {
      format: "atom",
      items: parseAtomEntries(doc, sourceUrl, baseUrl),
    };
  }

  const isRss =
    rootTag === "rss" ||
    rootTag === "rdf:rdf" ||
    doc.querySelectorAll("item").length > 0;
  if (!isRss) {
    return null;
  }

  return {
    format: "rss",
    items: parseRssItems(doc, sourceUrl, baseUrl),
  };
}

function parseRssItems(
  doc: XmlDocumentLike,
  sourceUrl: string,
  baseUrl: string,
): FeedCandidate[] {
  const items: FeedCandidate[] = [];
  const seen = new Set<string>();

  for (const item of Array.from(doc.querySelectorAll("item"))) {
    const rawLink =
      childText(item, ["link"]) ||
      rssPermalinkGuid(item);
    if (!rawLink) {
      continue;
    }
    const normalized = resolveNormalizedUrl(rawLink, baseUrl);
    if (!normalized || seen.has(normalized.url)) {
      continue;
    }
    seen.add(normalized.url);

    const title =
      cleanFeedTitle(childText(item, ["title"])) ||
      titleFromSlug(normalized.url);
    const excerpt = cleanFeedExcerpt(
      childText(item, ["description", "summary", "content:encoded", "encoded"]),
    );
    const publishedAt = parseFeedDate(
      childText(item, ["pubdate", "dc:date", "date", "published", "updated"]),
    );

    items.push({
      url: normalized.url,
      host: normalized.host,
      title,
      sourceUrl,
      ...(excerpt ? { excerpt } : {}),
      ...(publishedAt !== undefined ? { publishedAt } : {}),
    });
  }

  return items;
}

function parseAtomEntries(
  doc: XmlDocumentLike,
  sourceUrl: string,
  baseUrl: string,
): FeedCandidate[] {
  const items: FeedCandidate[] = [];
  const seen = new Set<string>();

  for (const entry of Array.from(doc.querySelectorAll("entry"))) {
    const rawLink = pickAtomLink(entry);
    if (!rawLink) {
      continue;
    }
    const normalized = resolveNormalizedUrl(rawLink, baseUrl);
    if (!normalized || seen.has(normalized.url)) {
      continue;
    }
    seen.add(normalized.url);

    const title =
      cleanFeedTitle(childText(entry, ["title"])) ||
      titleFromSlug(normalized.url);
    const excerpt = cleanFeedExcerpt(
      childText(entry, ["summary", "content"]),
    );
    const publishedAt = parseFeedDate(
      childText(entry, ["published", "updated", "dc:date"]),
    );

    items.push({
      url: normalized.url,
      host: normalized.host,
      title,
      sourceUrl,
      ...(excerpt ? { excerpt } : {}),
      ...(publishedAt !== undefined ? { publishedAt } : {}),
    });
  }

  return items;
}

function pickAtomLink(entry: XmlElementLike): string | undefined {
  const links = Array.from(entry.children).filter(
    (child) => child.tagName.toLowerCase() === "link",
  );
  let fallback: string | undefined;

  for (const link of links) {
    const href = (link.getAttribute("href") ?? "").trim();
    if (!href) {
      continue;
    }
    const rel = (link.getAttribute("rel") ?? "").trim().toLowerCase();
    const type = (link.getAttribute("type") ?? "").trim().toLowerCase();

    if (rel === "" || rel === "alternate") {
      if (!type || type.includes("html")) {
        return href;
      }
      fallback ??= href;
    } else if (
      !fallback &&
      rel !== "self" &&
      rel !== "replies" &&
      rel !== "hub" &&
      rel !== "enclosure" &&
      rel !== "edit"
    ) {
      fallback = href;
    }
  }

  if (fallback) {
    return fallback;
  }

  const id = childText(entry, ["id"]);
  if (id && /^https?:\/\//i.test(id)) {
    return id;
  }
  return undefined;
}

function rssPermalinkGuid(item: XmlElementLike): string | undefined {
  for (const child of Array.from(item.children)) {
    if (child.tagName.toLowerCase() !== "guid") {
      continue;
    }
    const isPermaLink = (child.getAttribute("isPermaLink") ?? "").toLowerCase();
    if (isPermaLink === "false") {
      continue;
    }
    const value = (child.textContent ?? "").trim();
    if (/^https?:\/\//i.test(value)) {
      return value;
    }
  }
  return undefined;
}

function childText(parent: XmlElementLike, tagNames: string[]): string | undefined {
  const children = Array.from(parent.children);
  for (const target of tagNames) {
    for (const child of children) {
      if (child.tagName.toLowerCase() === target) {
        const text = (child.textContent ?? "").trim();
        if (text) {
          return text;
        }
      }
    }
  }
  return undefined;
}

const MAX_HTML_AGGREGATOR_ITEMS = 60;

const AGGREGATOR_NON_ARTICLE_EXT =
  /\.(?:opml|xml|rss|atom|json|png|jpe?g|gif|webp|svg|ico|css|js|woff2?|ttf|eot|mp4|webm|mp3|zip)$/i;

const AGGREGATOR_NOISE_LABEL =
  /^(?:comments?|discuss|discussion|read more|more|source|link|via|permalink|share|hide|save|flag|favorite|subscribe|sign in|log in|\d+\s*(?:comments?|points?|pts?))$/i;

const AGGREGATOR_META_CLASS =
  /\b(?:source|site|sitebit|author|domain|byline|meta|tag|tags|badge|category|breadcrumb|share|social)\b/i;

const AGGREGATOR_TITLE_CLASS =
  /\b(?:title|titleline|headline|story|post|article)\b/i;

const DATE_HEADING_PATTERN =
  /^(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+)?(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+\d{4}|\d{4}-\d{2}-\d{2})$/i;

export function extractAggregatorHtmlItems(
  html: string,
  sourceUrl: string,
): FeedCandidate[] {
  if (!html || !/<a\b/i.test(html)) {
    return [];
  }

  const sourceHost = hostFromUrl(sourceUrl);
  const { document } = parseHTML(html);
  const root =
    document.querySelector("main, [role='main']") ??
    document.body ??
    document.documentElement;
  if (!root) {
    return [];
  }

  const items: FeedCandidate[] = [];
  const seen = new Set<string>();
  let currentDate: number | undefined;

  for (const el of Array.from(root.querySelectorAll("h1, h2, h3, h4, time, a[href]"))) {
    const tag = el.tagName.toUpperCase();
    if (hasChromeAncestor(el)) {
      continue;
    }

    if (tag === "TIME") {
      const parsed = parseHeadingOrTimeDate(
        el.getAttribute("datetime") ?? el.textContent ?? "",
      );
      if (parsed !== undefined) {
        currentDate = parsed;
      }
      continue;
    }

    if (tag === "H1" || tag === "H2" || tag === "H3" || tag === "H4") {
      const parsed = parseHeadingOrTimeDate(el.textContent ?? "");
      if (parsed !== undefined) {
        currentDate = parsed;
      }
      continue;
    }

    if (items.length >= MAX_HTML_AGGREGATOR_ITEMS) {
      break;
    }

    const href = (el.getAttribute("href") ?? "").trim();
    if (
      !href ||
      href.startsWith("#") ||
      href.startsWith("mailto:") ||
      href.startsWith("javascript:")
    ) {
      continue;
    }

    const resolved = resolveNormalizedUrl(href, sourceUrl);
    if (
      !resolved ||
      resolved.host === sourceHost ||
      NON_CONTENT_HOSTS.has(resolved.host) ||
      seen.has(resolved.url)
    ) {
      continue;
    }

    if (isAggregatorMetaAnchor(el)) {
      continue;
    }

    const parsedUrl = new URL(resolved.url);
    if (AGGREGATOR_NON_ARTICLE_EXT.test(parsedUrl.pathname)) {
      continue;
    }
    const pathSegments = parsedUrl.pathname.split("/").filter(Boolean);
    if (pathSegments.length === 0 && !parsedUrl.search) {
      continue;
    }

    const rawTitle = cleanFeedTitle(el.textContent ?? "");
    if (!rawTitle || rawTitle.length < 8 || AGGREGATOR_NOISE_LABEL.test(rawTitle)) {
      continue;
    }
    // Skip links whose text is just a bare hostname/URL.
    if (/^https?:\/\//i.test(rawTitle) || /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(rawTitle)) {
      continue;
    }

    seen.add(resolved.url);
    items.push({
      url: resolved.url,
      host: resolved.host,
      title: rawTitle,
      sourceUrl,
      ...(currentDate !== undefined ? { publishedAt: currentDate } : {}),
    });
  }

  return items;
}

function isAggregatorMetaAnchor(anchor: Element): boolean {
  const selfClass = anchor.getAttribute("class") ?? "";
  if (AGGREGATOR_TITLE_CLASS.test(selfClass)) {
    return false;
  }
  if (AGGREGATOR_META_CLASS.test(selfClass)) {
    return true;
  }
  let parent = anchor.parentElement;
  let depth = 0;
  while (parent && depth < 3) {
    const cls = parent.getAttribute("class") ?? "";
    if (AGGREGATOR_TITLE_CLASS.test(cls)) {
      return false;
    }
    if (AGGREGATOR_META_CLASS.test(cls)) {
      return true;
    }
    parent = parent.parentElement;
    depth += 1;
  }
  return false;
}

function parseHeadingOrTimeDate(raw: string): number | undefined {
  const cleaned = cleanDisplayText(raw);
  if (!cleaned || cleaned.length > 48) {
    return undefined;
  }
  // ISO timestamp with time component (from <time datetime="...">)
  if (/^\d{4}-\d{2}-\d{2}T/.test(cleaned)) {
    const ts = Date.parse(cleaned);
    return Number.isFinite(ts) ? ts : undefined;
  }
  if (!DATE_HEADING_PATTERN.test(cleaned)) {
    return undefined;
  }
  // Parse calendar date at 12:00 UTC so local timezone offsets don't shift days.
  const isoMatch = cleaned.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const ts = Date.UTC(
      Number(isoMatch[1]),
      Number(isoMatch[2]) - 1,
      Number(isoMatch[3]),
      12,
    );
    return Number.isFinite(ts) ? ts : undefined;
  }
  const ts = Date.parse(`${cleaned} 12:00:00 UTC`);
  return Number.isFinite(ts) ? ts : undefined;
}

function extractMainPageLinks(html: string, baseUrl: string): string[] {
  const { document } = parseHTML(html);
  const mainContainer = document.querySelector("main, [role='main'], article");
  const primaryAnchors = mainContainer
    ? Array.from(mainContainer.querySelectorAll("a[href]"))
    : [];

  const anchors =
    primaryAnchors.length >= 5
      ? primaryAnchors
      : Array.from(document.querySelectorAll("a[href]")).filter(
          (anchor) => !hasChromeAncestor(anchor),
        );

  const links: string[] = [];
  for (const anchor of anchors) {
    const href = (anchor.getAttribute("href") ?? "").trim();
    if (
      !href ||
      href.startsWith("#") ||
      href.startsWith("mailto:") ||
      href.startsWith("javascript:")
    ) {
      continue;
    }
    const resolved = resolveNormalizedUrl(href, baseUrl);
    if (!resolved) {
      continue;
    }
    // Skip bare homepages on the same host when measuring content links.
    const parsed = new URL(resolved.url);
    const sameHost = resolved.host === hostFromUrl(baseUrl);
    if (sameHost && (parsed.pathname === "/" || parsed.pathname === "")) {
      continue;
    }
    links.push(resolved.url);
  }
  return links;
}

function hasChromeAncestor(el: Element): boolean {
  let parent = el.parentElement;
  while (parent) {
    if (CHROME_ANCESTOR_TAGS.has(parent.tagName.toUpperCase())) {
      return true;
    }
    parent = parent.parentElement;
  }
  return false;
}

function resolveNormalizedUrl(
  rawUrl: string,
  baseUrl: string,
): SourceLink | null {
  try {
    const resolved = new URL(rawUrl.trim(), baseUrl).toString();
    const normalized = normalizeSourceUrl(resolved);
    return normalized.ok ? normalized.source : null;
  } catch {
    return null;
  }
}

function parseFeedDate(raw: string | undefined): number | undefined {
  if (!raw) {
    return undefined;
  }
  const timestamp = Date.parse(raw.trim());
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

function cleanFeedTitle(raw: string | undefined): string {
  if (!raw) {
    return "";
  }
  const stripped = raw.replace(/<[^>]+>/g, " ");
  return cleanDisplayText(stripped);
}

function cleanFeedExcerpt(raw: string | undefined): string | undefined {
  if (!raw) {
    return undefined;
  }
  const withoutBlocks = raw
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ");
  const stripped = decodeHtmlEntities(withoutBlocks)
    .replace(/<[^>]+>/g, " ");
  const flat = cleanDisplayText(stripped);
  if (!flat) {
    return undefined;
  }
  if (flat.length <= 240) {
    return flat;
  }
  return `${flat.slice(0, 237).trimEnd()}…`;
}

function titleFromSlug(url: string): string {
  const segment = new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? "";
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    // Keep raw segment when percent-encoding is malformed.
  }
  return (
    decoded
      .replace(/\.[a-z0-9]+$/i, "")
      .replace(/[-_]+/g, " ")
      .trim() || hostFromUrl(url)
  );
}

function hostFromUrl(url: string): string {
  try {
    return bareHost(new URL(url).hostname);
  } catch {
    return "";
  }
}

function bareHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
