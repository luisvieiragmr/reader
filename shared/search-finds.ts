import Exa from "exa-js";
import {
  collectArticleLinks,
  type ArticleLink,
  type LinkedPage,
} from "./article-links";
import type { SourceLink } from "./settings";

type ExaPage = {
  url?: string;
  title?: string | null;
  publishedDate?: string | null;
  highlights?: string[];
  extras?: { links?: string[] };
};

export type StoredFind = {
  url: string;
  title: string;
  excerpt?: string;
  publishedAt?: number;
};

export async function searchFinds(args: {
  apiKey: string;
  topics: string[];
  sources: SourceLink[];
}): Promise<ArticleLink[]> {
  const exa = new Exa(args.apiKey);
  const sourceHosts = args.sources.map((source) => source.host);
  const [ranked, fresh] = await Promise.all([
    exa.search(`latest articles about ${args.topics.join(", ")}`, {
      type: "auto",
      numResults: 10,
      includeDomains: sourceHosts,
      contents: {
        highlights: true,
        extras: { links: 12 },
      },
    }),
    exa.getContents(
      args.sources.map((source) => source.url),
      {
        highlights: true,
        extras: { links: 60 },
        maxAgeHours: 0,
        livecrawlTimeout: 20000,
      },
    ),
  ]);

  return collectArticleLinks({
    sourceHosts,
    topics: args.topics,
    pages: [
      ...toPages(ranked.results).filter(
        (page) => !isSourceListing(page.url, sourceHosts),
      ),
      ...toPages(fresh.results),
    ],
  });
}

export function toStoredFinds(articles: ArticleLink[]): StoredFind[] {
  return articles.map((article) => ({
    url: article.url,
    title: article.title,
    ...(article.excerpt ? { excerpt: article.excerpt } : {}),
    ...(article.publishedAt !== undefined
      ? { publishedAt: article.publishedAt }
      : {}),
  }));
}

function isSourceListing(url: string, sourceHosts: string[]): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (!sourceHosts.includes(host)) {
      return false;
    }
    const path = parsed.pathname.replace(/\/+$/, "");
    return (
      path === "" || path === "/front" || path === "/newest" || path === "/active"
    );
  } catch {
    return false;
  }
}

function toPages(results: ExaPage[] | undefined): LinkedPage[] {
  return (results ?? []).flatMap((result) => {
    if (!result.url) {
      return [];
    }
    const publishedAt = result.publishedDate
      ? Date.parse(result.publishedDate)
      : Number.NaN;
    return [
      {
        url: result.url,
        title: result.title,
        highlights: result.highlights,
        links: result.extras?.links,
        ...(Number.isFinite(publishedAt) ? { publishedAt } : {}),
      },
    ];
  });
}
