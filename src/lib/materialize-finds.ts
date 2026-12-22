import { extractArticle, type ExtractedArticle } from "./extract-article";
import { normalizeSourceUrl } from "../../shared/settings";

export type MaterializeFindItem =
  | string
  | {
      url: string;
      score?: number;
      discoveryKind?: "core" | "adjacent";
      discoveryNote?: string;
    };

export type MaterializedArticle = ReturnType<typeof toConvexArticle> & {
  score?: number;
  discoveryKind?: "core" | "adjacent";
  discoveryNote?: string;
};

export type MaterializeFindsOptions = {
  knownUrls?: Iterable<string>;
  scores?: Map<string, number> | Record<string, number>;
  extract?: (url: string) => Promise<ExtractedArticle>;
};

export function uniqueFindUrls(urls: string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const url of urls) {
    const normalized = normalizeSourceUrl(url);
    if (!normalized.ok || seen.has(normalized.source.url)) {
      continue;
    }
    seen.add(normalized.source.url);
    unique.push(normalized.source.url);
  }
  return unique;
}

export function toConvexArticle(article: ExtractedArticle) {
  return {
    url: article.url,
    title: article.title,
    bodyHtml: article.bodyHtml,
    wordCount: article.wordCount,
    ...(article.author ? { author: article.author } : {}),
    ...(article.source ? { source: article.source } : {}),
    ...(article.excerpt ? { excerpt: article.excerpt } : {}),
    ...(article.imageUrl ? { imageUrl: article.imageUrl } : {}),
    ...(article.publishedAt !== undefined
      ? { publishedAt: article.publishedAt }
      : {}),
  };
}

export async function materializeFinds(
  items: MaterializeFindItem[],
  save: (article: MaterializedArticle) => Promise<{ added: boolean }>,
  options?: MaterializeFindsOptions,
): Promise<number> {
  const known = buildKnownUrlSet(options?.knownUrls);
  const scoreMap = buildScoreMap(options?.scores);
  const queue = buildMaterializeQueue(items, known, scoreMap);
  const extractor = options?.extract ?? extractArticle;

  let added = 0;
  const workers = Math.min(4, queue.length);

  async function worker() {
    for (;;) {
      const next = queue.shift();
      if (!next) {
        return;
      }
      try {
        const extracted = await extractor(next.url);
        const article = toConvexArticle(extracted);
        const payload: MaterializedArticle = {
          ...article,
          ...(next.score !== undefined ? { score: next.score } : {}),
          ...(next.discoveryKind !== undefined
            ? { discoveryKind: next.discoveryKind }
            : {}),
          ...(next.discoveryNote ? { discoveryNote: next.discoveryNote } : {}),
        };
        const result = await save(payload);
        if (result.added) {
          added += 1;
        }
      } catch (error) {
        console.error(
          "Could not extract find",
          error instanceof Error ? error.message : "unknown error",
        );
      }
    }
  }

  await Promise.all(Array.from({ length: workers }, () => worker()));
  return added;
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

function buildScoreMap(
  scores: Map<string, number> | Record<string, number> | undefined,
): Map<string, number> {
  const result = new Map<string, number>();
  if (!scores) {
    return result;
  }
  const entries =
    scores instanceof Map ? scores.entries() : Object.entries(scores);
  for (const [rawUrl, score] of entries) {
    if (!Number.isFinite(score)) {
      continue;
    }
    const normalized = normalizeSourceUrl(rawUrl);
    if (normalized.ok) {
      result.set(normalized.source.url, score);
    } else if (rawUrl.trim()) {
      result.set(rawUrl.trim(), score);
    }
  }
  return result;
}

type QueuedFind = {
  url: string;
  score?: number;
  discoveryKind?: "core" | "adjacent";
  discoveryNote?: string;
};

function buildMaterializeQueue(
  items: MaterializeFindItem[],
  known: Set<string>,
  scoreMap: Map<string, number>,
): QueuedFind[] {
  const queue: QueuedFind[] = [];
  const byUrl = new Map<string, QueuedFind>();

  for (const item of items) {
    const rawUrl = typeof item === "string" ? item : item.url;
    const explicitScore =
      typeof item === "string" ? undefined : item.score;
    const discoveryKind =
      typeof item === "string" ? undefined : item.discoveryKind;
    const discoveryNote =
      typeof item === "string" ? undefined : item.discoveryNote;
    const normalized = normalizeSourceUrl(rawUrl);
    if (!normalized.ok) {
      continue;
    }
    const url = normalized.source.url;
    if (known.has(url)) {
      continue;
    }

    const score =
      explicitScore !== undefined && Number.isFinite(explicitScore)
        ? explicitScore
        : scoreMap.get(url);

    const existing = byUrl.get(url);
    if (existing) {
      if (existing.score === undefined && score !== undefined) {
        existing.score = score;
      }
      if (existing.discoveryKind === undefined && discoveryKind !== undefined) {
        existing.discoveryKind = discoveryKind;
      }
      if (existing.discoveryNote === undefined && discoveryNote) {
        existing.discoveryNote = discoveryNote;
      }
      continue;
    }

    const entry: QueuedFind = {
      url,
      ...(score !== undefined ? { score } : {}),
      ...(discoveryKind !== undefined ? { discoveryKind } : {}),
      ...(discoveryNote ? { discoveryNote } : {}),
    };
    byUrl.set(url, entry);
    queue.push(entry);
  }

  return queue;
}
