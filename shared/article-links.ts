import { normalizeSourceUrl, type SourceLink } from "./settings";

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
]);

export function collectArticleLinks(args: {
  pages: LinkedPage[];
  sourceHosts: string[];
  topics: string[];
}): ArticleLink[] {
  const sourceHosts = new Set(args.sourceHosts.map(bareHost));
  const found: ArticleLink[] = [];
  const seen = new Set<string>();

  for (const page of args.pages) {
    for (const link of linksFromPage(page, sourceHosts, args.topics)) {
      if (seen.has(link.url) || sourceHosts.has(link.host)) {
        continue;
      }
      seen.add(link.url);
      found.push(link);
      if (found.length >= MAX_FINDS) {
        return found;
      }
    }
  }

  return found;
}

function linksFromPage(
  page: LinkedPage,
  sourceHosts: Set<string>,
  topics: string[],
): ArticleLink[] {
  const pageLink = normalizeSourceUrl(page.url);
  if (!pageLink.ok) {
    return [];
  }
  const text = [page.title ?? "", ...(page.highlights ?? [])].join("\n");
  if (isListing(pageLink.source, sourceHosts)) {
    return listingArticles(page.links ?? [], text, sourceHosts, topics);
  }
  if (sourceHosts.has(pageLink.source.host)) {
    const outbound = firstOutbound(page.links ?? [], sourceHosts);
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
        ...(page.publishedAt !== undefined ? { publishedAt: page.publishedAt } : {}),
      },
    ];
  }
  if (!matchesTopics(`${text} ${titleFromSlug(pageLink.source.url)}`, topics)) {
    return [];
  }
  const excerpt = clip(page.highlights?.[0]);
  return [
    {
      url: pageLink.source.url,
      host: pageLink.source.host,
      title: cleanTitle(page.title) || titleFromSlug(pageLink.source.url),
      ...(excerpt ? { excerpt } : {}),
      ...(page.publishedAt !== undefined ? { publishedAt: page.publishedAt } : {}),
    },
  ];
}

function listingArticles(
  links: string[],
  text: string,
  sourceHosts: Set<string>,
  topics: string[],
): ArticleLink[] {
  const external = links.flatMap((link) => {
    const normalized = usableLink(link, sourceHosts);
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
    const title = titleForLink(text, link);
    if (!matchesTopics(`${title} ${titleFromSlug(link.url)}`, topics)) {
      continue;
    }
    articles.push({ url: link.url, host: link.host, title });
  }
  return articles;
}

function firstOutbound(
  links: string[],
  sourceHosts: Set<string>,
): SourceLink | null {
  for (const link of links) {
    const normalized = usableLink(link, sourceHosts);
    if (normalized) {
      return normalized;
    }
  }
  return null;
}

function usableLink(link: string, sourceHosts: Set<string>): SourceLink | null {
  const normalized = normalizeSourceUrl(link);
  if (!normalized.ok) {
    return null;
  }
  if (
    sourceHosts.has(normalized.source.host) ||
    JUNK_HOSTS.has(normalized.source.host)
  ) {
    return null;
  }
  return normalized.source;
}

function isListing(link: SourceLink, sourceHosts: Set<string>): boolean {
  if (!sourceHosts.has(link.host)) {
    return false;
  }
  const path = new URL(link.url).pathname.replace(/\/+$/, "");
  return path === "" || path === "/front" || path === "/newest" || path === "/active";
}

function hasArticlePath(url: string): boolean {
  const parts = new URL(url).pathname.split("/").filter(Boolean);
  if (parts.length === 0) {
    return false;
  }
  const last = parts[parts.length - 1].toLowerCase();
  if (INDEX_SEGMENTS.has(last)) {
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

function titleForLink(text: string, link: SourceLink): string {
  const lines = text
    .split(/\n/)
    .map((line) => line.trim())
    .filter(Boolean);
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
        if (line.length > 2 && !line.includes(".") && !/^(via|authored|caches|points)\b/i.test(line)) {
          return cleanTitle(line);
        }
      }
    }
  }
  const slug = titleFromSlug(link.url);
  const words = slug.toLowerCase().split(/\s+/).filter((word) => word.length > 3);
  let best: { line: string; score: number } | null = null;
  for (const line of lines) {
    if (line.length < 12) {
      continue;
    }
    const lowered = line.toLowerCase();
    const score = words.filter((word) => lowered.includes(word)).length;
    if (score >= 2 && (!best || score > best.score)) {
      best = { line, score };
    }
  }
  return cleanTitle(best?.line ?? slug);
}

function titleFromSlug(url: string): string {
  const segment = new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? "";
  return decodeURIComponent(segment).replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ");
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
