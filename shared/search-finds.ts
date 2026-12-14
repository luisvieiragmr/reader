import { createOpenAI } from "@ai-sdk/openai";
import { generateText, Output } from "ai";
import Exa from "exa-js";
import { z } from "zod";
import {
  collectArticleLinks,
  isSourceListingUrl,
  matchesTopics,
  MAX_FINDS,
  type ArticleLink,
  type LinkedPage,
} from "./article-links";
import {
  pollSourceFeeds,
  type SourceFetchUpdate,
} from "./feed-discovery";
import {
  normalizeSourceUrl,
  type SourceKind,
  type SourceLink,
} from "./settings";

const DAY_MS = 24 * 60 * 60 * 1000;
const SEARCH_WINDOW_DAYS = 14;
const DEFAULT_TOPIC_BATCH_SIZE = 4;
const MAX_TOPIC_BATCHES = 5;
const MAX_LLM_CANDIDATES = 60;
const MAX_PER_HOST = 4;
const MIN_RELEVANCE_SCORE = 0.2;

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
  score?: number;
};

export type RankedArticleLink = ArticleLink & {
  score: number;
  sourceUrl?: string;
};

export type SearchFindsArgs = {
  apiKey: string;
  openaiApiKey?: string;
  topics: string[];
  mutedTopics?: string[];
  sources: SourceLink[];
  hostAffinity?: Record<string, number>;
  fetcher?: (url: string) => Promise<Response>;
  now?: number;
};

export type SearchFindsResult = {
  articles: RankedArticleLink[];
  sourceUpdates: SourceFetchUpdate[];
};

export type CandidateFind = ArticleLink & {
  sourceUrl?: string;
  fromFeed?: boolean;
  fromExaSearch?: boolean;
};

const llmRelevanceSchema = z.object({
  scores: z.array(
    z.object({
      index: z.number().int(),
      relevance: z.number().min(0).max(1),
    }),
  ),
});

const TOPIC_SCORING_SYSTEM = `You score candidate articles for relevance to a reader's topics of interest.
For each numbered candidate, output a relevance score from 0.0 to 1.0:
- 0.0: completely unrelated to the reader's topics, OR primarily about any muted topic listed
- 0.2-0.4: only loosely or tangentially related
- 0.5-0.75: meaningfully relevant (including closely related concepts, tools, or synonyms)
- 0.8-1.0: directly focused on one or more of the reader's topics
Return one entry for every candidate index.`;

export async function searchFinds(
  args: SearchFindsArgs,
): Promise<RankedArticleLink[]> {
  const result = await searchFindsDetailed(args);
  return result.articles;
}

export async function searchFindsDetailed(
  args: SearchFindsArgs,
): Promise<SearchFindsResult> {
  const now = args.now ?? Date.now();
  if (args.sources.length === 0) {
    return { articles: [], sourceUpdates: [] };
  }

  // 1. Feed-first: poll native RSS / Atom / JSON feeds for configured sources.
  const pollResult = await pollSourceFeeds({
    sources: args.sources,
    fetcher: args.fetcher,
    now,
    maxAgeDays: SEARCH_WINDOW_DAYS,
  });

  const sourceKinds: Record<string, SourceKind> = {};
  const sourceByHost = new Map<string, SourceLink>();
  for (const source of args.sources) {
    const host = bareHost(source.host);
    sourceByHost.set(host, source);
    if (source.kind) {
      sourceKinds[host] = source.kind;
    }
  }
  for (const update of pollResult.sourceUpdates) {
    const host = hostFromUrl(update.url);
    if (host) {
      sourceKinds[host] = update.kind;
    }
  }

  const sourceHosts = Array.from(
    new Set(args.sources.map((source) => bareHost(source.host))),
  );

  // 2. Run topic-batched Exa search (with 14-day freshness window) + Exa livecrawl fallback ONLY for feedless sources.
  const startPublishedDate = new Date(
    now - SEARCH_WINDOW_DAYS * DAY_MS,
  ).toISOString();
  const topicBatches = batchTopics(args.topics);
  const feedlessSources = pollResult.feedlessSources;

  let rankedPages: LinkedPage[] = [];
  let freshPages: LinkedPage[] = [];

  if (args.apiKey) {
    const exa = new Exa(args.apiKey);

    const searchPromises = topicBatches.map((batch) =>
      exa
        .search(`latest articles about ${batch.join(", ")}`, {
          type: "auto",
          numResults: 10,
          includeDomains: sourceHosts,
          startPublishedDate,
          contents: {
            highlights: true,
            extras: { links: 12 },
          },
        })
        .then((response) => toPages(response.results as ExaPage[] | undefined))
        .catch(() => [] as LinkedPage[]),
    );

    const livecrawlPromise =
      feedlessSources.length > 0
        ? exa
            .getContents(
              feedlessSources.map((source) => source.url),
              {
                highlights: true,
                extras: { links: 60 },
                maxAgeHours: 0,
                livecrawlTimeout: 20000,
              },
            )
            .then((response) =>
              toPages(response.results as ExaPage[] | undefined),
            )
            .catch(() => [] as LinkedPage[])
        : Promise.resolve([] as LinkedPage[]);

    const [searchBatches, livecrawl] = await Promise.all([
      Promise.all(searchPromises),
      livecrawlPromise,
    ]);

    rankedPages = searchBatches
      .flat()
      .filter(
        (page) =>
          !isSourceListingUrl(page.url, sourceHosts, sourceKinds, args.sources),
      );
    freshPages = livecrawl;
  }

  // 3. Collect and merge candidates from feeds, Exa search, and Exa livecrawl fallback.
  const byUrl = new Map<string, CandidateFind>();

  for (const item of pollResult.items) {
    mergeCandidate(byUrl, {
      url: item.url,
      title: item.title,
      host: item.host,
      sourceUrl: item.sourceUrl,
      ...(item.excerpt ? { excerpt: item.excerpt } : {}),
      ...(item.publishedAt !== undefined
        ? { publishedAt: item.publishedAt }
        : {}),
      fromFeed: true,
    });
  }

  const exaSearchLinks = collectArticleLinks({
    sourceHosts,
    sourceKinds,
    sources: args.sources,
    topics: args.topics,
    pages: rankedPages,
    skipTopicFilter: true,
    maxLinks: 80,
  });

  for (const link of exaSearchLinks) {
    const matchedSource = sourceByHost.get(bareHost(link.host));
    mergeCandidate(byUrl, {
      ...link,
      ...(matchedSource ? { sourceUrl: matchedSource.url } : {}),
      fromExaSearch: true,
    });
  }

  const livecrawlCountsBySource = new Map<string, number>();
  for (const page of freshPages) {
    const pageSource = matchSourceForPage(page.url, feedlessSources);
    const extracted = collectArticleLinks({
      sourceHosts,
      sourceKinds,
      sources: args.sources,
      topics: args.topics,
      pages: [page],
      skipTopicFilter: true,
      maxLinks: 40,
    });
    if (pageSource && extracted.length > 0) {
      livecrawlCountsBySource.set(
        pageSource.url,
        (livecrawlCountsBySource.get(pageSource.url) ?? 0) + extracted.length,
      );
    }
    for (const link of extracted) {
      mergeCandidate(byUrl, {
        ...link,
        ...(pageSource ? { sourceUrl: pageSource.url } : {}),
      });
    }
  }

  const sourceUpdates = pollResult.sourceUpdates.map((update) => {
    const livecrawlCount = livecrawlCountsBySource.get(update.url);
    if (!update.lastError && update.itemCount === 0 && livecrawlCount) {
      return { ...update, itemCount: livecrawlCount };
    }
    return update;
  });

  const allCandidates = Array.from(byUrl.values());
  if (allCandidates.length === 0) {
    return { articles: [], sourceUpdates };
  }

  // 4. Optional single cheap batched LLM topic relevance scoring with graceful fallback.
  const preRanked = [...allCandidates].sort((left, right) => {
    const leftPre =
      computeLexicalScore(left, args.topics) * 0.7 +
      computeFreshnessScore(left.publishedAt, now) * 0.3;
    const rightPre =
      computeLexicalScore(right, args.topics) * 0.7 +
      computeFreshnessScore(right.publishedAt, now) * 0.3;
    return rightPre - leftPre;
  });

  const llmPool = preRanked.slice(0, MAX_LLM_CANDIDATES);
  const llmScores =
    args.openaiApiKey && args.topics.length > 0
      ? await scoreCandidatesWithLlm({
          openaiApiKey: args.openaiApiKey,
          topics: args.topics,
          mutedTopics: args.mutedTopics,
          candidates: llmPool,
        })
      : undefined;

  // 5. Composite scoring (relevance + freshness + host affinity) + per-host diversity cap.
  const articles = rankFinds({
    candidates: preRanked,
    topics: args.topics,
    llmScores,
    hostAffinity: args.hostAffinity,
    now,
    maxPerHost: MAX_PER_HOST,
    maxFinds: MAX_FINDS,
  });

  return { articles, sourceUpdates };
}

export function batchTopics(
  topics: string[],
  batchSize = DEFAULT_TOPIC_BATCH_SIZE,
  maxBatches = MAX_TOPIC_BATCHES,
): string[][] {
  const cleaned = topics.map((topic) => topic.trim()).filter(Boolean);
  if (cleaned.length === 0) {
    return [];
  }
  const effectiveBatchSize = Math.max(
    batchSize,
    Math.ceil(cleaned.length / maxBatches),
  );
  const batches: string[][] = [];
  for (let i = 0; i < cleaned.length; i += effectiveBatchSize) {
    batches.push(cleaned.slice(i, i + effectiveBatchSize));
  }
  return batches;
}

export function computeFreshnessScore(
  publishedAt: number | undefined,
  now: number,
): number {
  if (publishedAt === undefined || !Number.isFinite(publishedAt)) {
    return 0.45;
  }
  const ageDays = Math.max(0, (now - publishedAt) / DAY_MS);
  return Math.exp(-ageDays / 7);
}

export function computeAffinityBonus(
  host: string,
  hostAffinity?: Record<string, number>,
): number {
  if (!hostAffinity) {
    return 0;
  }
  const normalized = bareHost(host);
  const raw = hostAffinity[normalized] ?? hostAffinity[host] ?? 0;
  if (!Number.isFinite(raw) || raw === 0) {
    return 0;
  }
  return Math.tanh(raw / 3) * 0.2;
}

export function computeLexicalScore(
  candidate: {
    url: string;
    title: string;
    excerpt?: string;
    fromExaSearch?: boolean;
  },
  topics: string[],
): number {
  if (topics.length === 0) {
    return 0.5;
  }

  const slug = slugText(candidate.url);
  const titleText = `${candidate.title} ${slug}`;
  const fullText = `${titleText} ${candidate.excerpt ?? ""}`;

  let exactMatches = 0;
  let titleExactMatches = 0;
  let partialMatches = 0;

  for (const topic of topics) {
    if (matchesTopics(fullText, [topic])) {
      exactMatches += 1;
      if (matchesTopics(titleText, [topic])) {
        titleExactMatches += 1;
      }
      continue;
    }

    const tokens = topic
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length >= 4);
    if (
      tokens.length >= 2 &&
      tokens.some((token) => matchesTopics(fullText, [token]))
    ) {
      partialMatches += 1;
    }
  }

  let score = 0;
  if (exactMatches >= 2) {
    score = 0.85 + Math.min(0.1, (exactMatches - 2) * 0.05);
  } else if (exactMatches === 1) {
    score = titleExactMatches > 0 ? 0.72 : 0.62;
  } else if (partialMatches > 0) {
    score = Math.min(0.45, 0.25 + (partialMatches - 1) * 0.1);
  }

  if (candidate.fromExaSearch) {
    score = score > 0 ? Math.min(0.98, Math.max(score, 0.55) + 0.1) : 0.55;
  }

  return clamp01(score);
}

export function rankFinds(args: {
  candidates: CandidateFind[];
  topics: string[];
  llmScores?: Map<number, number>;
  hostAffinity?: Record<string, number>;
  now: number;
  maxPerHost?: number;
  maxFinds?: number;
}): RankedArticleLink[] {
  const maxPerHost = args.maxPerHost ?? MAX_PER_HOST;
  const maxFinds = args.maxFinds ?? MAX_FINDS;
  const scored: RankedArticleLink[] = [];

  for (let index = 0; index < args.candidates.length; index += 1) {
    const candidate = args.candidates[index];
    const llmScore = args.llmScores?.get(index);
    const relevance =
      args.topics.length === 0
        ? 0.5
        : llmScore !== undefined && Number.isFinite(llmScore)
          ? clamp01(llmScore)
          : computeLexicalScore(candidate, args.topics);

    if (args.topics.length > 0 && relevance < MIN_RELEVANCE_SCORE) {
      continue;
    }

    const freshness = computeFreshnessScore(candidate.publishedAt, args.now);
    const affinityBonus = computeAffinityBonus(candidate.host, args.hostAffinity);
    const rawScore = relevance * 0.7 + freshness * 0.25 + affinityBonus;
    const score = Math.max(0, Math.round(rawScore * 10_000) / 10_000);

    scored.push({
      url: candidate.url,
      title: candidate.title,
      host: candidate.host,
      ...(candidate.excerpt ? { excerpt: candidate.excerpt } : {}),
      ...(candidate.publishedAt !== undefined
        ? { publishedAt: candidate.publishedAt }
        : {}),
      ...(candidate.sourceUrl ? { sourceUrl: candidate.sourceUrl } : {}),
      score,
    });
  }

  scored.sort((left, right) => {
    if (right.score !== left.score) {
      return right.score - left.score;
    }
    const leftPub = left.publishedAt ?? 0;
    const rightPub = right.publishedAt ?? 0;
    if (rightPub !== leftPub) {
      return rightPub - leftPub;
    }
    return left.url.localeCompare(right.url);
  });

  const ranked: RankedArticleLink[] = [];
  const hostCounts = new Map<string, number>();

  for (const item of scored) {
    const host = bareHost(item.host);
    const count = hostCounts.get(host) ?? 0;
    if (count >= maxPerHost) {
      continue;
    }
    hostCounts.set(host, count + 1);
    ranked.push(item);
    if (ranked.length >= maxFinds) {
      break;
    }
  }

  return ranked;
}

export function toStoredFinds(
  articles: Array<ArticleLink | RankedArticleLink>,
): StoredFind[] {
  return articles.map((article) => {
    const score = "score" in article ? article.score : undefined;
    return {
      url: article.url,
      title: article.title,
      ...(article.excerpt ? { excerpt: article.excerpt } : {}),
      ...(article.publishedAt !== undefined
        ? { publishedAt: article.publishedAt }
        : {}),
      ...(score !== undefined ? { score } : {}),
    };
  });
}

async function scoreCandidatesWithLlm(args: {
  openaiApiKey: string;
  topics: string[];
  mutedTopics?: string[];
  candidates: CandidateFind[];
}): Promise<Map<number, number> | undefined> {
  if (args.candidates.length === 0 || args.topics.length === 0) {
    return undefined;
  }

  try {
    const openai = createOpenAI({ apiKey: args.openaiApiKey });
    const lines = args.candidates.map((candidate, index) => {
      const excerpt = candidate.excerpt ? ` — ${candidate.excerpt.slice(0, 160)}` : "";
      return `[${index}] ${candidate.title}${excerpt} (${candidate.host})`;
    });
    const mutedLine =
      args.mutedTopics && args.mutedTopics.length > 0
        ? `\nMuted topics (score 0.0): ${args.mutedTopics.join(", ")}`
        : "";
    const prompt = `Topics: ${args.topics.join(", ")}${mutedLine}\n\nCandidates:\n${lines.join("\n")}`;

    const result = await generateText({
      model: openai("gpt-5.4-mini"),
      system: TOPIC_SCORING_SYSTEM,
      prompt,
      output: Output.object({ schema: llmRelevanceSchema }),
    });

    const scores = new Map<number, number>();
    for (const entry of result.output.scores) {
      if (
        entry.index >= 0 &&
        entry.index < args.candidates.length &&
        Number.isFinite(entry.relevance)
      ) {
        scores.set(entry.index, clamp01(entry.relevance));
      }
    }
    return scores.size > 0 ? scores : undefined;
  } catch {
    return undefined;
  }
}

function mergeCandidate(
  byUrl: Map<string, CandidateFind>,
  incoming: CandidateFind,
): void {
  const normalized = normalizeSourceUrl(incoming.url);
  if (!normalized.ok) {
    return;
  }
  const url = normalized.source.url;
  const host = normalized.source.host;
  const existing = byUrl.get(url);

  if (!existing) {
    byUrl.set(url, { ...incoming, url, host });
    return;
  }

  byUrl.set(url, {
    url,
    host,
    title:
      incoming.title.length > existing.title.length
        ? incoming.title
        : existing.title,
    ...(existing.excerpt || incoming.excerpt
      ? { excerpt: existing.excerpt ?? incoming.excerpt }
      : {}),
    ...(existing.publishedAt !== undefined || incoming.publishedAt !== undefined
      ? { publishedAt: existing.publishedAt ?? incoming.publishedAt }
      : {}),
    ...(existing.sourceUrl || incoming.sourceUrl
      ? { sourceUrl: existing.sourceUrl ?? incoming.sourceUrl }
      : {}),
    fromFeed: Boolean(existing.fromFeed || incoming.fromFeed),
    fromExaSearch: Boolean(existing.fromExaSearch || incoming.fromExaSearch),
  });
}

function matchSourceForPage(
  pageUrl: string,
  sources: SourceLink[],
): SourceLink | undefined {
  const normalized = normalizeSourceUrl(pageUrl);
  if (!normalized.ok) {
    return undefined;
  }
  const exact = sources.find((source) => source.url === normalized.source.url);
  if (exact) {
    return exact;
  }
  return sources.find(
    (source) => bareHost(source.host) === normalized.source.host,
  );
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

function slugText(url: string): string {
  try {
    const segment = new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? "";
    return decodeURIComponent(segment)
      .replace(/\.[a-z0-9]+$/i, "")
      .replace(/[-_]+/g, " ");
  } catch {
    return "";
  }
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

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}
