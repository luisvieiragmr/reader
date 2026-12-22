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
const MAX_LLM_CANDIDATES = 100;
const LLM_BATCH_SIZE = 50;
const MAX_CANDIDATES_PER_MANUAL_SOURCE = 24;
const MAX_CANDIDATES_PER_LEARNED_SOURCE = 8;
const MAX_PER_HOST = 4;
const MAX_PER_MANUAL_SOURCE = 6;
const MAX_PER_LEARNED_SOURCE = 2;
const MAX_LEARNED_FINDS = 2;
const MAX_EXPLORE_FINDS = 2;
const EXPLORE_MIN_SCORE = 0.45;
const FAIRNESS_MIN_SCORE = 0.5;
const FAIRNESS_SLOTS_PER_SOURCE = 2;
const MIN_RELEVANCE_SCORE = 0.2;

const EXPLORE_EXCLUDED_DOMAINS = [
  "x.com",
  "twitter.com",
  "youtube.com",
  "reddit.com",
  "medium.com",
  "linkedin.com",
  "facebook.com",
  "instagram.com",
  "tiktok.com",
  "github.com",
  "wikipedia.org",
  "amazon.com",
];

const LOCALIZED_DUPLICATE_PATH = /^\/[a-z]{2}-[a-z]{2}\//i;
const MARKETING_CASE_STUDY_PATH =
  /\/(?:customer-stories|case-studies|customers|press-releases)\//i;

const LEXICAL_STOP_WORDS = new Set([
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
  "as",
  "be",
  "do",
  "if",
  "it",
  "no",
  "so",
  "up",
  "we",
  "my",
  "are",
  "but",
  "not",
  "you",
  "all",
  "can",
  "had",
  "her",
  "was",
  "one",
  "our",
  "out",
  "has",
  "his",
  "how",
  "its",
  "may",
  "new",
  "now",
  "old",
  "see",
  "two",
  "way",
  "who",
  "with",
  "from",
]);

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

export type DiscoveryKind = "core" | "adjacent";

export type RankedArticleLink = ArticleLink & {
  score: number;
  sourceUrl?: string;
  discoveryKind?: DiscoveryKind;
  discoveryNote?: string;
};

export type AdjacentTopicInput = {
  label: string;
  rationale?: string;
};

export type SearchFindsArgs = {
  apiKey: string;
  openaiApiKey?: string;
  topics: string[];
  mutedTopics?: string[];
  adjacentTopics?: AdjacentTopicInput[];
  sources: SourceLink[];
  hostAffinity?: Record<string, number>;
  knownUrls?: Iterable<string>;
  fetcher?: (url: string) => Promise<Response>;
  now?: number;
};

export type SearchFindsResult = {
  articles: RankedArticleLink[];
  sourceUpdates: SourceFetchUpdate[];
};

export type CandidateFind = ArticleLink & {
  sourceUrl?: string;
  sourceUrls?: string[];
  sourceRank?: number;
  fromFeed?: boolean;
  fromExaSearch?: boolean;
  discoveryKind?: DiscoveryKind;
  discoveryNote?: string;
};

export type LlmScoreEntry =
  | number
  | {
      relevance: number;
      adjacent?: boolean;
    };

const llmRelevanceSchema = z.object({
  scores: z.array(
    z.object({
      index: z.number().int(),
      relevance: z.number().min(0).max(1),
      adjacent: z.boolean().optional(),
    }),
  ),
});

const TOPIC_SCORING_SYSTEM = `You are a sharp technical editor curating articles from a reader's favorite sites.
For each numbered candidate, output a calibrated score from 0.0 to 1.0 AND set adjacent: true/false:

Topic fit (use semantic understanding, not literal keyword matching):
- Recognize models, tools, libraries, vendors, and subfields (e.g., Claude/Opus/Sonnet/GPT/Kimi/agents/evals/MCP -> AI; CSS/WebKit/browsers/Servo/Temporal/Vercel/Next.js/Git/web standards -> Web dev; indie games/engines/graphics/Steam -> Gaming).
- Score 0.0 for anything primarily about a muted topic.

Editorial substance & adjacent flag:
- 0.80-1.00 (adjacent: false): Major launch, deep primary engineering write-up, important security warning, or standout front-page discussion directly aligned with the reader's core topics.
- 0.55-0.79 (adjacent: false): Solid technical post, release notes, insightful take, or genuinely interesting game/dev feature matching the reader's core topics.
- 0.45-0.68 (adjacent: true): High-craft, standout story slightly outside the reader's core topics (or exploring one of their adjacent topics) that meaningfully broadens their perspective.
- 0.20-0.44: Tangential, minor news, routine changelog, or light chatter.
- 0.00-0.19: Unrelated, vendor B2B customer story / sales case study / marketing fluff, job listing, or localized non-English duplicate.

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

  // 1. Feed-first: poll native RSS / Atom / JSON feeds and direct aggregator HTML.
  const pollResult = await pollSourceFeeds({
    sources: args.sources,
    fetcher: args.fetcher,
    now,
    maxAgeDays: SEARCH_WINDOW_DAYS,
  });

  const sourceKinds: Record<string, SourceKind> = {};
  const sourceByHost = new Map<string, SourceLink>();
  const learnedSourceUrls = new Set<string>();
  const learnedRootHosts = new Set<string>();

  for (const source of args.sources) {
    const host = bareHost(source.host);
    sourceByHost.set(host, source);
    if (source.kind) {
      sourceKinds[host] = source.kind;
    }
    if (source.learned) {
      learnedSourceUrls.add(source.url);
      learnedRootHosts.add(host);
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
  const manualSourceHosts = Array.from(
    new Set(
      args.sources
        .filter((source) => !source.learned)
        .map((source) => bareHost(source.host)),
    ),
  );
  const exaSearchHosts =
    manualSourceHosts.length > 0 ? manualSourceHosts : sourceHosts;

  // 2. Run topic-batched Exa search (manual sources only so learned domains cannot flood)
  //    + Exa livecrawl fallback ONLY for feedless sources.
  const startPublishedDate = new Date(
    now - SEARCH_WINDOW_DAYS * DAY_MS,
  ).toISOString();
  const topicBatches = batchTopics(args.topics);
  const feedlessSources = pollResult.feedlessSources;

  let rankedPages: LinkedPage[] = [];
  let freshPages: LinkedPage[] = [];
  let adjacentPages: Array<{ topic: AdjacentTopicInput; pages: LinkedPage[] }> = [];

  if (args.apiKey) {
    const exa = new Exa(args.apiKey);

    const searchPromises = topicBatches.map((batch) =>
      exa
        .search(`latest articles about ${batch.join(", ")}`, {
          type: "auto",
          numResults: 10,
          includeDomains: exaSearchHosts,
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

    const adjacentExcludeDomains = Array.from(
      new Set([...sourceHosts, ...EXPLORE_EXCLUDED_DOMAINS]),
    );
    const adjacentSearchPromises = (args.adjacentTopics ?? [])
      .slice(0, 2)
      .map((topic) =>
        exa
          .search(`deep technical essay or engineering post about ${topic.label}`, {
            type: "auto",
            numResults: 6,
            excludeDomains: adjacentExcludeDomains,
            startPublishedDate,
            contents: {
              highlights: true,
            },
          })
          .then((response) => ({
            topic,
            pages: toPages(response.results as ExaPage[] | undefined),
          }))
          .catch(() => ({ topic, pages: [] as LinkedPage[] })),
      );

    const [searchBatches, livecrawl, adjacentResults] = await Promise.all([
      Promise.all(searchPromises),
      livecrawlPromise,
      Promise.all(adjacentSearchPromises),
    ]);

    rankedPages = searchBatches
      .flat()
      .filter(
        (page) =>
          !isSourceListingUrl(page.url, sourceHosts, sourceKinds, args.sources),
      );
    freshPages = livecrawl;
    adjacentPages = adjacentResults;
  }

  // 3. Collect and merge candidates from feeds/HTML, Exa search, and Exa livecrawl fallback.
  const byUrl = new Map<string, CandidateFind>();
  const rankCounterBySource = new Map<string, number>();
  const nextRank = (sourceUrl: string | undefined): number => {
    const key = sourceUrl ?? "__other__";
    const rank = rankCounterBySource.get(key) ?? 0;
    rankCounterBySource.set(key, rank + 1);
    return rank;
  };

  for (const item of pollResult.items) {
    if (isNoiseCandidateUrl(item.url)) {
      continue;
    }
    mergeCandidate(byUrl, {
      url: item.url,
      title: item.title,
      host: item.host,
      sourceUrl: item.sourceUrl,
      sourceRank: nextRank(item.sourceUrl),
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
    if (isNoiseCandidateUrl(link.url)) {
      continue;
    }
    const matchedSource = findSourceForHost(link.host, sourceByHost);
    mergeCandidate(byUrl, {
      ...link,
      ...(matchedSource ? { sourceUrl: matchedSource.url } : {}),
      sourceRank: nextRank(matchedSource?.url),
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
    }).filter((link) => !isNoiseCandidateUrl(link.url));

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
        sourceRank: nextRank(pageSource?.url),
      });
    }
  }

  for (const group of adjacentPages) {
    for (const page of group.pages) {
      if (!page.url || isNoiseCandidateUrl(page.url)) {
        continue;
      }
      const normalized = normalizeSourceUrl(page.url);
      if (!normalized.ok) {
        continue;
      }
      try {
        const parsed = new URL(normalized.source.url);
        if (parsed.pathname === "/" || parsed.pathname === "") {
          continue;
        }
      } catch {
        continue;
      }
      const title = (page.title ?? "").replace(/\s+/g, " ").trim();
      if (!title || title.length < 10) {
        continue;
      }
      const excerpt = page.highlights?.[0]?.replace(/\s+/g, " ").trim().slice(0, 220);
      mergeCandidate(byUrl, {
        url: normalized.source.url,
        host: normalized.source.host,
        title,
        ...(excerpt ? { excerpt } : {}),
        ...(page.publishedAt !== undefined ? { publishedAt: page.publishedAt } : {}),
        sourceRank: nextRank("__adjacent__"),
        fromExaSearch: true,
        discoveryKind: "adjacent",
        discoveryNote: `Adjacent · ${group.topic.label}`,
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

  // 4. Filter out already-known URLs BEFORE LLM scoring and BEFORE MAX_FINDS capping.
  const knownSet = buildKnownUrlSet(args.knownUrls);
  const allCandidates = Array.from(byUrl.values()).filter(
    (candidate) => !knownSet.has(candidate.url),
  );
  if (allCandidates.length === 0) {
    return { articles: [], sourceUpdates };
  }

  // 5. Build a per-source stratified LLM pool (so no high-volume source starves others)
  //    and run batched gpt-5.4-mini editorial scoring with graceful lexical fallback.
  const llmPool = selectLlmCandidates({
    candidates: allCandidates,
    sources: args.sources,
    learnedSourceUrls,
    now,
  });

  const llmScoresByUrl =
    args.openaiApiKey && args.topics.length > 0
      ? await scoreCandidatesWithLlm({
          openaiApiKey: args.openaiApiKey,
          topics: args.topics,
          mutedTopics: args.mutedTopics,
          adjacentTopics: args.adjacentTopics,
          candidates: llmPool,
        })
      : undefined;

  const llmScoresByIndex = llmScoresByUrl
    ? mapUrlScoresToIndices(allCandidates, llmScoresByUrl)
    : undefined;

  // 6. Composite scoring (editorial relevance + freshness + affinity + cross-source boost)
  //    + per-source fairness + learned-source & host diversity caps.
  const articles = rankFinds({
    candidates: allCandidates,
    topics: args.topics,
    llmScores: llmScoresByIndex,
    hostAffinity: args.hostAffinity,
    learnedSourceUrls,
    learnedRootHosts,
    now,
    maxPerHost: MAX_PER_HOST,
    maxFinds: MAX_FINDS,
  });

  return { articles, sourceUpdates };
}

export function selectLlmCandidates(args: {
  candidates: CandidateFind[];
  sources: SourceLink[];
  learnedSourceUrls?: Set<string>;
  now: number;
  maxCandidates?: number;
}): CandidateFind[] {
  const maxCandidates = args.maxCandidates ?? MAX_LLM_CANDIDATES;
  if (args.candidates.length <= maxCandidates) {
    return args.candidates;
  }

  const learned = args.learnedSourceUrls ?? new Set<string>();
  const buckets = new Map<string, CandidateFind[]>();

  for (const candidate of args.candidates) {
    const key = candidate.sourceUrl ?? "__other__";
    const list = buckets.get(key) ?? [];
    list.push(candidate);
    buckets.set(key, list);
  }

  // Within each source bucket, prefer fresher / earlier-listed items (NOT keyword matches).
  for (const list of buckets.values()) {
    list.sort((a, b) => {
      const pubA = a.publishedAt ?? 0;
      const pubB = b.publishedAt ?? 0;
      if (pubA !== pubB) {
        return pubB - pubA;
      }
      const rankA = a.sourceRank ?? Number.MAX_SAFE_INTEGER;
      const rankB = b.sourceRank ?? Number.MAX_SAFE_INTEGER;
      if (rankA !== rankB) {
        return rankA - rankB;
      }
      return a.url.localeCompare(b.url);
    });
  }

  const manualKeys: string[] = [];
  const learnedKeys: string[] = [];
  const seenKeys = new Set<string>();

  for (const source of args.sources) {
    if (!buckets.has(source.url) || seenKeys.has(source.url)) {
      continue;
    }
    seenKeys.add(source.url);
    if (source.learned || learned.has(source.url)) {
      learnedKeys.push(source.url);
    } else {
      manualKeys.push(source.url);
    }
  }
  for (const key of buckets.keys()) {
    if (!seenKeys.has(key)) {
      manualKeys.push(key);
    }
  }

  const selected: CandidateFind[] = [];
  const picked = new Set<string>();
  const cursors = new Map<string, number>();

  const takeRoundRobin = (keys: string[], perSourceLimit: number) => {
    let progress = true;
    while (selected.length < maxCandidates && progress) {
      progress = false;
      for (const key of keys) {
        if (selected.length >= maxCandidates) {
          break;
        }
        const cursor = cursors.get(key) ?? 0;
        if (cursor >= perSourceLimit) {
          continue;
        }
        const bucket = buckets.get(key) ?? [];
        if (cursor >= bucket.length) {
          continue;
        }
        cursors.set(key, cursor + 1);
        const item = bucket[cursor];
        if (!picked.has(item.url)) {
          picked.add(item.url);
          selected.push(item);
        }
        progress = true;
      }
    }
  };

  // First round-robin manual sources, then learned sources, then backfill any spare capacity.
  takeRoundRobin(manualKeys, MAX_CANDIDATES_PER_MANUAL_SOURCE);
  takeRoundRobin(learnedKeys, MAX_CANDIDATES_PER_LEARNED_SOURCE);
  takeRoundRobin(manualKeys, maxCandidates);

  return selected;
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
  return Math.tanh(raw / 3) * 0.15;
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
      .filter((token) => token.length >= 2 && !LEXICAL_STOP_WORDS.has(token));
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
  llmScores?: Map<number, LlmScoreEntry>;
  hostAffinity?: Record<string, number>;
  learnedSourceUrls?: Iterable<string>;
  learnedRootHosts?: Iterable<string>;
  now: number;
  maxPerHost?: number;
  maxPerSource?: number;
  maxPerLearnedSource?: number;
  maxLearnedFinds?: number;
  maxExploreFinds?: number;
  maxFinds?: number;
}): RankedArticleLink[] {
  const maxPerHost = args.maxPerHost ?? MAX_PER_HOST;
  const maxPerSource = args.maxPerSource ?? MAX_PER_MANUAL_SOURCE;
  const maxPerLearnedSource = args.maxPerLearnedSource ?? MAX_PER_LEARNED_SOURCE;
  const maxLearnedFinds = args.maxLearnedFinds ?? MAX_LEARNED_FINDS;
  const maxFinds = args.maxFinds ?? MAX_FINDS;
  const maxExploreFinds =
    args.maxExploreFinds ?? (maxFinds >= 6 ? MAX_EXPLORE_FINDS : 0);

  const learnedSources = new Set(args.learnedSourceUrls ?? []);
  const learnedRoots = new Set(
    Array.from(args.learnedRootHosts ?? [], (host) => bareHost(host)),
  );
  for (const url of learnedSources) {
    const host = hostFromUrl(url);
    if (host) {
      learnedRoots.add(host);
    }
  }

  const distinctManualSources = new Set<string>();
  for (const candidate of args.candidates) {
    if (candidate.sourceUrl && !learnedSources.has(candidate.sourceUrl)) {
      distinctManualSources.add(candidate.sourceUrl);
    }
  }
  const hasMultipleManualSources = distinctManualSources.size >= 2;
  const hasAnyManualSource = distinctManualSources.size >= 1;

  type ScoredEntry = RankedArticleLink & {
    isLearned: boolean;
    isAdjacent: boolean;
    hostGroup: string;
  };

  const scored: ScoredEntry[] = [];

  for (let index = 0; index < args.candidates.length; index += 1) {
    const candidate = args.candidates[index];
    const llmEntry = args.llmScores?.get(index);
    const llmScore =
      typeof llmEntry === "number" ? llmEntry : llmEntry?.relevance;
    const llmAdjacent =
      typeof llmEntry === "object" && llmEntry !== null
        ? Boolean(llmEntry.adjacent)
        : false;
    const relevance =
      args.topics.length === 0
        ? 0.5
        : llmScore !== undefined && Number.isFinite(llmScore)
          ? clamp01(llmScore)
          : computeLexicalScore(candidate, args.topics);

    if (args.topics.length > 0 && relevance < MIN_RELEVANCE_SCORE) {
      continue;
    }

    const host = bareHost(candidate.host);
    const matchedLearnedRoot = matchRootHost(host, learnedRoots);
    const candidateSources = candidate.sourceUrls ?? (candidate.sourceUrl ? [candidate.sourceUrl] : []);
    const fromAnyManualSource = candidateSources.some(
      (sourceUrl) => !learnedSources.has(sourceUrl),
    );
    const isLearned =
      !fromAnyManualSource &&
      Boolean(
        (candidate.sourceUrl && learnedSources.has(candidate.sourceUrl)) ||
          matchedLearnedRoot,
      );
    const isAdjacent =
      candidate.discoveryKind === "adjacent" || (llmAdjacent && !isLearned);

    const baseFreshness = computeFreshnessScore(candidate.publishedAt, args.now);
    const freshness =
      isLearned && candidate.publishedAt === undefined
        ? Math.min(baseFreshness, 0.35)
        : baseFreshness;
    const affinityBonus = computeAffinityBonus(candidate.host, args.hostAffinity);
    const sourceCount = candidateSources.length;
    const crossSourceBonus =
      sourceCount >= 2 ? Math.min(0.15, (sourceCount - 1) * 0.08) : 0;

    const rawScore =
      relevance * 0.72 + freshness * 0.22 + affinityBonus + crossSourceBonus;
    const score = Math.max(0, Math.round(rawScore * 10_000) / 10_000);
    const discoveryNote = isAdjacent
      ? candidate.discoveryNote ?? "Adjacent standout"
      : undefined;

    scored.push({
      url: candidate.url,
      title: candidate.title,
      host: candidate.host,
      ...(candidate.excerpt ? { excerpt: candidate.excerpt } : {}),
      ...(candidate.publishedAt !== undefined
        ? { publishedAt: candidate.publishedAt }
        : {}),
      ...(candidate.sourceUrl ? { sourceUrl: candidate.sourceUrl } : {}),
      ...(isAdjacent
        ? { discoveryKind: "adjacent" as const, ...(discoveryNote ? { discoveryNote } : {}) }
        : { discoveryKind: "core" as const }),
      score,
      isLearned,
      isAdjacent,
      hostGroup: matchedLearnedRoot ?? host,
    });
  }

  scored.sort(compareScored);

  const ranked: ScoredEntry[] = [];
  const pickedUrls = new Set<string>();
  const hostCounts = new Map<string, number>();
  const sourceCounts = new Map<string, number>();
  let learnedCount = 0;
  let exploreCount = 0;

  const canTake = (item: ScoredEntry, allowExplore = true): boolean => {
    if (pickedUrls.has(item.url) || ranked.length >= maxFinds) {
      return false;
    }
    if (item.isAdjacent && !allowExplore) {
      return false;
    }
    if (item.isAdjacent && maxExploreFinds > 0 && exploreCount >= maxExploreFinds) {
      return false;
    }
    const effectiveHostCap = item.isLearned
      ? Math.min(maxPerHost, maxPerLearnedSource)
      : maxPerHost;
    if ((hostCounts.get(item.hostGroup) ?? 0) >= effectiveHostCap) {
      return false;
    }
    if (item.isLearned && hasAnyManualSource && learnedCount >= maxLearnedFinds) {
      return false;
    }
    if (item.sourceUrl) {
      const cap = item.isLearned
        ? maxPerLearnedSource
        : hasMultipleManualSources
          ? maxPerSource
          : maxFinds;
      if ((sourceCounts.get(item.sourceUrl) ?? 0) >= cap) {
        return false;
      }
    }
    return true;
  };

  const take = (item: ScoredEntry) => {
    pickedUrls.add(item.url);
    hostCounts.set(item.hostGroup, (hostCounts.get(item.hostGroup) ?? 0) + 1);
    if (item.sourceUrl) {
      sourceCounts.set(item.sourceUrl, (sourceCounts.get(item.sourceUrl) ?? 0) + 1);
    }
    if (item.isLearned) {
      learnedCount += 1;
    }
    if (item.isAdjacent) {
      exploreCount += 1;
    }
    ranked.push(item);
  };

  // Pass 1: per-source fairness so every manual source with strong core items gets representation.
  if (hasMultipleManualSources) {
    const manualBuckets = new Map<string, ScoredEntry[]>();
    for (const item of scored) {
      if (
        item.isLearned ||
        item.isAdjacent ||
        !item.sourceUrl ||
        item.score < FAIRNESS_MIN_SCORE
      ) {
        continue;
      }
      const list = manualBuckets.get(item.sourceUrl) ?? [];
      list.push(item);
      manualBuckets.set(item.sourceUrl, list);
    }
    for (let slot = 0; slot < FAIRNESS_SLOTS_PER_SOURCE; slot += 1) {
      for (const bucket of manualBuckets.values()) {
        const candidate = bucket.find((item) => canTake(item, false));
        if (candidate) {
          take(candidate);
        }
      }
    }
  }

  // Pass 2: reserve up to maxExploreFinds slots for standout adjacent / expansion finds.
  if (maxExploreFinds > 0) {
    const adjacentPool = scored.filter(
      (item) => item.isAdjacent && item.score >= EXPLORE_MIN_SCORE,
    );
    // Prefer one from open-web and one from existing sources when both exist.
    const openWebFirst = adjacentPool.find((item) => !item.sourceUrl && canTake(item, true));
    if (openWebFirst) {
      take(openWebFirst);
    }
    const inSourceFirst = adjacentPool.find(
      (item) => Boolean(item.sourceUrl) && canTake(item, true),
    );
    if (inSourceFirst) {
      take(inSourceFirst);
    }
    for (const item of adjacentPool) {
      if (exploreCount >= maxExploreFinds || ranked.length >= maxFinds) {
        break;
      }
      if (canTake(item, true)) {
        take(item);
      }
    }
  }

  // Pass 3: fill remaining slots globally with core candidates first, then any leftover candidates.
  for (const item of scored) {
    if (ranked.length >= maxFinds) {
      break;
    }
    if (canTake(item, false)) {
      take(item);
    }
  }
  for (const item of scored) {
    if (ranked.length >= maxFinds) {
      break;
    }
    if (canTake(item, true)) {
      take(item);
    }
  }

  ranked.sort(compareScored);

  return ranked.map(
    ({
      isLearned: _isLearned,
      isAdjacent: _isAdjacent,
      hostGroup: _hostGroup,
      ...article
    }) => article,
  );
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
  adjacentTopics?: AdjacentTopicInput[];
  candidates: CandidateFind[];
}): Promise<Map<string, { relevance: number; adjacent?: boolean }> | undefined> {
  if (args.candidates.length === 0 || args.topics.length === 0) {
    return undefined;
  }

  const openai = createOpenAI({ apiKey: args.openaiApiKey });
  const batches: CandidateFind[][] = [];
  for (let i = 0; i < args.candidates.length; i += LLM_BATCH_SIZE) {
    batches.push(args.candidates.slice(i, i + LLM_BATCH_SIZE));
  }

  const mutedLine =
    args.mutedTopics && args.mutedTopics.length > 0
      ? `\nMuted topics (score 0.0): ${args.mutedTopics.join(", ")}`
      : "";
  const adjacentLine =
    args.adjacentTopics && args.adjacentTopics.length > 0
      ? `\nAdjacent explore topics (mark adjacent: true): ${args.adjacentTopics.map((t) => t.label).join(", ")}`
      : "";

  const batchResults = await Promise.all(
    batches.map(async (batch) => {
      try {
        const lines = batch.map((candidate, index) => {
          const excerpt = candidate.excerpt
            ? ` — ${candidate.excerpt.slice(0, 160)}`
            : "";
          const sourceHost = candidate.sourceUrl
            ? hostFromUrl(candidate.sourceUrl)
            : "";
          const via =
            sourceHost && sourceHost !== bareHost(candidate.host)
              ? ` via ${sourceHost}`
              : candidate.discoveryNote
                ? ` [${candidate.discoveryNote}]`
                : "";
          return `[${index}] ${candidate.title}${excerpt} (${candidate.host}${via})`;
        });
        const prompt = `Topics: ${args.topics.join(", ")}${adjacentLine}${mutedLine}\n\nCandidates:\n${lines.join("\n")}`;

        const result = await generateText({
          model: openai("gpt-5.4-mini"),
          system: TOPIC_SCORING_SYSTEM,
          prompt,
          output: Output.object({ schema: llmRelevanceSchema }),
        });

        const scores = new Map<string, { relevance: number; adjacent?: boolean }>();
        for (const entry of result.output.scores) {
          if (
            entry.index >= 0 &&
            entry.index < batch.length &&
            Number.isFinite(entry.relevance)
          ) {
            scores.set(batch[entry.index].url, {
              relevance: clamp01(entry.relevance),
              ...(entry.adjacent !== undefined ? { adjacent: entry.adjacent } : {}),
            });
          }
        }
        return scores;
      } catch {
        return new Map<string, { relevance: number; adjacent?: boolean }>();
      }
    }),
  );

  const merged = new Map<string, { relevance: number; adjacent?: boolean }>();
  for (const map of batchResults) {
    for (const [url, score] of map) {
      merged.set(url, score);
    }
  }
  return merged.size > 0 ? merged : undefined;
}

function mapUrlScoresToIndices(
  candidates: CandidateFind[],
  scoresByUrl: Map<string, { relevance: number; adjacent?: boolean }>,
): Map<number, LlmScoreEntry> {
  const byIndex = new Map<number, LlmScoreEntry>();
  for (let i = 0; i < candidates.length; i += 1) {
    const score = scoresByUrl.get(candidates[i].url);
    if (score !== undefined) {
      byIndex.set(i, score);
    }
  }
  return byIndex;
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

  const incomingSources = incoming.sourceUrls ?? (incoming.sourceUrl ? [incoming.sourceUrl] : []);

  if (!existing) {
    byUrl.set(url, {
      ...incoming,
      url,
      host,
      ...(incomingSources.length > 0 ? { sourceUrls: [...new Set(incomingSources)] } : {}),
    });
    return;
  }

  const mergedSources = Array.from(
    new Set([
      ...(existing.sourceUrls ?? (existing.sourceUrl ? [existing.sourceUrl] : [])),
      ...incomingSources,
    ]),
  );
  const mergedRank =
    existing.sourceRank !== undefined && incoming.sourceRank !== undefined
      ? Math.min(existing.sourceRank, incoming.sourceRank)
      : (existing.sourceRank ?? incoming.sourceRank);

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
    ...(mergedSources.length > 0 ? { sourceUrls: mergedSources } : {}),
    ...(mergedRank !== undefined ? { sourceRank: mergedRank } : {}),
    fromFeed: Boolean(existing.fromFeed || incoming.fromFeed),
    fromExaSearch: Boolean(existing.fromExaSearch || incoming.fromExaSearch),
    ...(existing.discoveryKind === "core" || incoming.discoveryKind === "core"
      ? { discoveryKind: "core" as const }
      : existing.discoveryKind || incoming.discoveryKind
        ? { discoveryKind: existing.discoveryKind ?? incoming.discoveryKind }
        : {}),
    ...(existing.discoveryNote || incoming.discoveryNote
      ? { discoveryNote: existing.discoveryNote ?? incoming.discoveryNote }
      : {}),
  });
}

function buildKnownUrlSet(knownUrls: Iterable<string> | undefined): Set<string> {
  const known = new Set<string>();
  if (!knownUrls) {
    return known;
  }
  for (const raw of knownUrls) {
    const trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }
    known.add(trimmed);
    const normalized = normalizeSourceUrl(trimmed);
    if (normalized.ok) {
      known.add(normalized.source.url);
    }
  }
  return known;
}

function isNoiseCandidateUrl(url: string): boolean {
  try {
    const pathname = new URL(url).pathname;
    if (
      LOCALIZED_DUPLICATE_PATH.test(pathname) &&
      !/^\/en(?:-[a-z]{2})?\//i.test(pathname)
    ) {
      return true;
    }
    if (MARKETING_CASE_STUDY_PATH.test(pathname)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function findSourceForHost(
  host: string,
  sourceByHost: Map<string, SourceLink>,
): SourceLink | undefined {
  const clean = bareHost(host);
  const exact = sourceByHost.get(clean);
  if (exact) {
    return exact;
  }
  for (const [sourceHost, source] of sourceByHost) {
    if (clean.endsWith(`.${sourceHost}`)) {
      return source;
    }
  }
  return undefined;
}

function matchRootHost(host: string, roots: Set<string>): string | undefined {
  if (roots.has(host)) {
    return host;
  }
  for (const root of roots) {
    if (host.endsWith(`.${root}`)) {
      return root;
    }
  }
  return undefined;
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

function compareScored(
  left: RankedArticleLink,
  right: RankedArticleLink,
): number {
  if (right.score !== left.score) {
    return right.score - left.score;
  }
  const leftPub = left.publishedAt ?? 0;
  const rightPub = right.publishedAt ?? 0;
  if (rightPub !== leftPub) {
    return rightPub - leftPub;
  }
  return left.url.localeCompare(right.url);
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
