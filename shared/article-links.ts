import { isKnownAggregatorHost } from "./feed-discovery";
import {
  normalizeSourceUrl,
  type SourceKind,
  type SourceLink,
} from "./settings";

export const MAX_FINDS = 20;

export type ArticleLink = {
  url: string;
  title: string;
  host: string;
  excerpt?: string;
  publishedAt?: number;
};

export type LinkedPage = {
  url: string;
  title?: string | null;
  highlights?: string[];
  links?: string[];
  publishedAt?: number;
};

const JUNK_HOSTS = new Set([
  "archive.org",
  "web.archive.org",
  "ghostarchive.org",
  "hn.algolia.com",
]);

const INDEX_SEGMENTS = new Set([
  "blog",
  "blogs",
  "tag",
  "tags",
  "engineering",
  "posts",
  "news",
  "articles",
  "article",
  "writing",
  "archive",
  "archives",
  "category",
  "categories",
  "topic",
  "topics",
  "author",
  "authors",
  "page",
  "about",
  "contact",
  "privacy",
  "terms",
  "subscribe",
  "newsletter",
  "search",
  "login",
  "signup",
  "rss",
  "feed",
  "atom",
  "front",
  "newest",
  "active",
]);

const NON_ARTICLE_PREFIXES = new Set([
  "tag",
  "tags",
  "category",
  "categories",
  "topic",
  "topics",
  "author",
  "authors",
  "page",
  "atom",
  "feed",
  "rss",
]);

const SLUG_STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "of",
  "in",
  "to",
  "on",
  "for",
  "and",
  "or",
  "is",
  "at",
  "by",
  "with",
]);

export function collectArticleLinks(args: {
  pages: LinkedPage[];
  sourceHosts: string[];
  topics: string[];
  sourceKinds?: Record<string, SourceKind>;
  sources?: SourceLink[];
  skipTopicFilter?: boolean;
  maxLinks?: number;
}): ArticleLink[] {
  const { sourceHosts, aggregatorHosts } = resolveHostSets(
    args.sourceHosts,
    args.sourceKinds,
    args.sources,
  );
  const skipTopicFilter = args.skipTopicFilter ?? false;
  const maxLinks = args.maxLinks ?? MAX_FINDS;
  const found: ArticleLink[] = [];
  const seen = new Set<string>();

  for (const page of args.pages) {
    for (const link of linksFromPage(
      page,
      sourceHosts,
      aggregatorHosts,
      args.topics,
      skipTopicFilter,
    )) {
      if (seen.has(link.url) || aggregatorHosts.has(link.host)) {
        continue;
      }
      seen.add(link.url);
      found.push(link);
      if (found.length >= maxLinks) {
        return found;
      }
    }
  }

  return found;
}

export function isSourceListingUrl(
  url: string,
  sourceHosts: string[],
  sourceKinds?: Record<string, SourceKind>,
  sources?: SourceLink[],
): boolean {
  const parsed = normalizeSourceUrl(url);
  if (!parsed.ok) {
    return false;
  }
  const sets = resolveHostSets(sourceHosts, sourceKinds, sources);
  if (!sets.sourceHosts.has(parsed.source.host)) {
    return false;
  }
  if (sets.aggregatorHosts.has(parsed.source.host)) {
    return isAggregatorListing(parsed.source);
  }
  return isPublicationListing(parsed.source);
}

function resolveHostSets(
  rawSourceHosts: string[],
  sourceKinds?: Record<string, SourceKind>,
  sources?: SourceLink[],
): { sourceHosts: Set<string>; aggregatorHosts: Set<string> } {
  const kindByHost = new Map<string, SourceKind>();
  const sourceHosts = new Set(rawSourceHosts.map(bareHost));

  for (const source of sources ?? []) {
    const host = bareHost(source.host);
    sourceHosts.add(host);
    if (source.kind) {
      kindByHost.set(host, source.kind);
    }
  }
  for (const [host, kind] of Object.entries(sourceKinds ?? {})) {
    kindByHost.set(bareHost(host), kind);
  }

  const aggregatorHosts = new Set<string>();
  for (const host of sourceHosts) {
    const kind = kindByHost.get(host);
    if (
      kind === "aggregator" ||
      (kind === undefined && isKnownAggregatorHost(host))
    ) {
      aggregatorHosts.add(host);
    }
  }

  return { sourceHosts, aggregatorHosts };
}

function linksFromPage(
  page: LinkedPage,
  sourceHosts: Set<string>,
  aggregatorHosts: Set<string>,
  topics: string[],
  skipTopicFilter: boolean,
): ArticleLink[] {
  const pageLink = normalizeSourceUrl(page.url);
  if (!pageLink.ok) {
    return [];
  }
  const text = [page.title ?? "", ...(page.highlights ?? [])].join("\n");
  const isAggregator = aggregatorHosts.has(pageLink.source.host);
  const isKnownSource = sourceHosts.has(pageLink.source.host);

  if (isAggregator) {
    if (isAggregatorListing(pageLink.source)) {
      return listingArticles(
        page.links ?? [],
        text,
        aggregatorHosts,
        topics,
        skipTopicFilter,
      );
    }
    const outbound = firstOutbound(page.links ?? [], aggregatorHosts);
    if (!outbound) {
      return [];
    }
    const excerpt = clip(page.highlights?.[0]);
    return [
      {
        url: outbound.url,
        host: outbound.host,
        title: cleanTitle(page.title) || titleFromSlug(outbound.url),
        ...(excerpt ? { excerpt } : {}),
        ...(page.publishedAt !== undefined
          ? { publishedAt: page.publishedAt }
          : {}),
      },
    ];
  }

  if (isKnownSource && isPublicationListing(pageLink.source)) {
    return publicationListingArticles(
      page.links ?? [],
      text,
      pageLink.source.host,
      topics,
      skipTopicFilter,
    );
  }

  if (
    !skipTopicFilter &&
    !matchesTopics(`${text} ${titleFromSlug(pageLink.source.url)}`, topics)
  ) {
    return [];
  }
  const excerpt = clip(page.highlights?.[0]);
  return [
    {
      url: pageLink.source.url,
      host: pageLink.source.host,
      title: cleanTitle(page.title) || titleFromSlug(pageLink.source.url),
      ...(excerpt ? { excerpt } : {}),
      ...(page.publishedAt !== undefined
        ? { publishedAt: page.publishedAt }
        : {}),
    },
  ];
}

function listingArticles(
  links: string[],
  text: string,
  skipHosts: Set<string>,
  topics: string[],
  skipTopicFilter: boolean,
): ArticleLink[] {
  const external = links.flatMap((link) => {
    const normalized = usableLink(link, skipHosts);
    return normalized ? [normalized] : [];
  });
  const hostsWithPath = new Set(
    external.filter((link) => hasArticlePath(link.url)).map((link) => link.host),
  );
  const candidates = external.filter(
    (link) => hasArticlePath(link.url) || !hostsWithPath.has(link.host),
  );
  const articles: ArticleLink[] = [];
  for (const link of candidates) {
    const title = titleForLink(text, link, false);
    if (
      !skipTopicFilter &&
      !matchesTopics(`${title} ${titleFromSlug(link.url)}`, topics)
    ) {
      continue;
    }
    articles.push({ url: link.url, host: link.host, title });
  }
  return articles;
}

function publicationListingArticles(
  links: string[],
  text: string,
  publicationHost: string,
  topics: string[],
  skipTopicFilter: boolean,
): ArticleLink[] {
  const articles: ArticleLink[] = [];
  const seen = new Set<string>();

  for (const rawLink of links) {
    const normalized = normalizeSourceUrl(rawLink);
    if (!normalized.ok) {
      continue;
    }
    const link = normalized.source;
    if (
      link.host !== publicationHost ||
      JUNK_HOSTS.has(link.host) ||
      !hasArticlePath(link.url) ||
      seen.has(link.url)
    ) {
      continue;
    }
    seen.add(link.url);

    const title = titleForLink(text, link, true);
    if (
      !skipTopicFilter &&
      !matchesTopics(`${title} ${titleFromSlug(link.url)}`, topics)
    ) {
      continue;
    }
    articles.push({ url: link.url, host: link.host, title });
  }

  return articles;
}

function firstOutbound(
  links: string[],
  skipHosts: Set<string>,
): SourceLink | null {
  for (const link of links) {
    const normalized = usableLink(link, skipHosts);
    if (normalized) {
      return normalized;
    }
  }
  return null;
}

function usableLink(link: string, skipHosts: Set<string>): SourceLink | null {
  const normalized = normalizeSourceUrl(link);
  if (!normalized.ok) {
    return null;
  }
  if (
    skipHosts.has(normalized.source.host) ||
    JUNK_HOSTS.has(normalized.source.host)
  ) {
    return null;
  }
  return normalized.source;
}

function isAggregatorListing(link: SourceLink): boolean {
  const path = new URL(link.url).pathname.replace(/\/+$/, "");
  return (
    path === "" ||
    path === "/front" ||
    path === "/newest" ||
    path === "/active" ||
    path === "/top" ||
    path === "/best" ||
    path === "/recent"
  );
}

function isPublicationListing(link: SourceLink): boolean {
  const path = new URL(link.url).pathname.replace(/\/+$/, "");
  if (path === "" || path === "/front" || path === "/newest" || path === "/active") {
    return true;
  }
  return !hasArticlePath(link.url);
}

export function hasArticlePath(url: string): boolean {
  const parts = new URL(url).pathname.split("/").filter(Boolean);
  if (parts.length === 0) {
    return false;
  }
  const last = parts[parts.length - 1].toLowerCase();
  if (INDEX_SEGMENTS.has(last)) {
    return false;
  }
  if (parts.some((part) => NON_ARTICLE_PREFIXES.has(part.toLowerCase()))) {
    return false;
  }
  if (/\.(?:xml|rss|atom|json|css|js|ico|png|jpg|jpeg|svg|webp)$/i.test(last)) {
    return false;
  }
  return last.length >= 8 || last.includes("-") || parts.length >= 2;
}

export function matchesTopics(text: string, topics: string[]): boolean {
  return topics.some((topic) => topicPattern(topic).test(text));
}

function topicPattern(topic: string): RegExp {
  const words = topic
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((word, index, all) => {
      if (index === all.length - 1 && word.endsWith("s") && word.length > 3) {
        return `${escapeRegExp(word.slice(0, -1))}s?`;
      }
      return escapeRegExp(word);
    });
  return new RegExp(`(?:^|[^a-z0-9])${words.join("[^a-z0-9]+")}(?:[^a-z0-9]|$)`, "i");
}

function titleForLink(
  text: string,
  link: SourceLink,
  skipHostMatch: boolean,
): string {
  const lines = text
    .split(/\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!skipHostMatch) {
    for (let index = 0; index < lines.length; index += 1) {
      if (!lines[index].toLowerCase().includes(link.host)) {
        continue;
      }
      const parenthetical = lines[index].match(/^(.*?)\s*\([^)]*\)\s*$/);
      if (parenthetical && parenthetical[1].trim().length > 2) {
        return cleanTitle(parenthetical[1]);
      }
      if (lines[index].toLowerCase().replace(/^https?:\/\//, "") === link.host) {
        for (let previous = index - 1; previous >= 0; previous -= 1) {
          const line = lines[previous].replace(/^#{1,6}\s*/, "");
          if (
            line.length > 2 &&
            !line.includes(".") &&
            !/^(via|authored|caches|points)\b/i.test(line)
          ) {
            return cleanTitle(line);
          }
        }
      }
    }
  }
  const slug = titleFromSlug(link.url);
  const words = slug
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.length >= 2 && !SLUG_STOP_WORDS.has(word));
  const minMatches = Math.min(2, words.length);
  let best: { line: string; score: number } | null = null;
  if (minMatches > 0) {
    for (const line of lines) {
      if (line.length < 10) {
        continue;
      }
      const lowered = line.toLowerCase();
      const score = words.filter((word) => lowered.includes(word)).length;
      if (score >= minMatches && (!best || score > best.score)) {
        best = { line, score };
      }
    }
  }
  return cleanTitle(best?.line ?? slug);
}

function titleFromSlug(url: string): string {
  const segment = new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? "";
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    // Keep raw segment when percent-encoding is malformed.
  }
  return decoded
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[-_]+/g, " ");
}

function cleanTitle(title: string | null | undefined): string {
  return (title ?? "")
    .replace(/^#{1,6}\s*/, "")
    .replace(/\s+\|\s+(Hacker News|Lobsters|Engineering Blogs).*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function clip(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  const flat = value.replace(/\s+/g, " ").trim();
  if (flat.length <= 240) {
    return flat;
  }
  return `${flat.slice(0, 237).trimEnd()}…`;
}

function bareHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
