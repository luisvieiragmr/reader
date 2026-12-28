import type { SearchCollection } from "./content-chunker";

export const RRF_K = 60;
export const ORIGINAL_QUERY_WEIGHT = 2;
export const EXPANDED_QUERY_WEIGHT = 1;
export const TOP_RANK_1_BONUS = 0.05;
export const TOP_RANK_2_3_BONUS = 0.02;

export type TypedSubQuery = {
  type: "lex" | "vec" | "hyde";
  query: string;
};

export type RankedCandidate = {
  id: string;
  sourceKey: string;
  rank: number; // 0-indexed
  backendScore: number;
};

export type RankedListInput = {
  source: "fts" | "vec";
  queryType: "original" | "lex" | "vec" | "hyde";
  query: string;
  weight: number;
  items: readonly RankedCandidate[];
};

export type RrfContribution = {
  source: "fts" | "vec";
  queryType: "original" | "lex" | "vec" | "hyde";
  query: string;
  rank: number; // 1-indexed for readability
  weight: number;
  backendScore: number;
  rrfContribution: number;
};

export type FusionExplain = {
  rrfRank: number;
  baseScore: number;
  topRankBonus: number;
  totalRrfScore: number;
  normalizedScore: number;
  rerankScore?: number;
  rrfWeight?: number;
  contributions: RrfContribution[];
};

export type FusedCandidate = {
  id: string;
  sourceKey: string;
  score: number; // calibrated 0..1
  rrfScore: number;
  topRankBonus: number;
  matchedChunkCount: number;
  explain: FusionExplain;
};

/**
 * QMD-adapted Reciprocal Rank Fusion (k=60):
 * - Original query lists carry 2x weight; expanded/typed variants carry 1x.
 * - Top-rank bonus (+0.05 for #1 in any list, +0.02 for #2-3) preserves exact matches.
 * - Calibrates final score into [0, 1] relative to theoretical max RRF for the active lists.
 */
export function fuseRankedLists(
  lists: readonly RankedListInput[],
  options: { k?: number } = {},
): FusedCandidate[] {
  const k = options.k ?? RRF_K;
  const activeLists = lists.filter((list) => list.items.length > 0 && list.weight > 0);
  if (activeLists.length === 0) {
    return [];
  }

  type Acc = {
    id: string;
    sourceKey: string;
    baseScore: number;
    bestRank: number;
    contributions: RrfContribution[];
  };

  const byId = new Map<string, Acc>();
  let maxPossibleBase = 0;

  for (const list of activeLists) {
    maxPossibleBase += list.weight / (k + 1);
    const seenInList = new Set<string>();
    for (let i = 0; i < list.items.length; i += 1) {
      const item = list.items[i]!;
      if (seenInList.has(item.id)) {
        continue;
      }
      seenInList.add(item.id);
      const rank = item.rank >= 0 ? item.rank : i;
      const rrfContribution = list.weight / (k + rank + 1);
      const existing = byId.get(item.id);
      const contrib: RrfContribution = {
        source: list.source,
        queryType: list.queryType,
        query: list.query,
        rank: rank + 1,
        weight: list.weight,
        backendScore: Number(item.backendScore.toFixed(4)),
        rrfContribution: Number(rrfContribution.toFixed(6)),
      };
      if (existing) {
        existing.baseScore += rrfContribution;
        if (rank < existing.bestRank) {
          existing.bestRank = rank;
        }
        existing.contributions.push(contrib);
      } else {
        byId.set(item.id, {
          id: item.id,
          sourceKey: item.sourceKey,
          baseScore: rrfContribution,
          bestRank: rank,
          contributions: [contrib],
        });
      }
    }
  }

  const maxPossibleTotal = maxPossibleBase + TOP_RANK_1_BONUS;
  const results: FusedCandidate[] = [];

  for (const acc of byId.values()) {
    const topRankBonus =
      acc.bestRank === 0
        ? TOP_RANK_1_BONUS
        : acc.bestRank <= 2
          ? TOP_RANK_2_3_BONUS
          : 0;
    const totalRrf = acc.baseScore + topRankBonus;
    const normalizedScore =
      maxPossibleTotal > 0 ? clamp01(totalRrf / maxPossibleTotal) : 0;
    results.push({
      id: acc.id,
      sourceKey: acc.sourceKey,
      score: round4(normalizedScore),
      rrfScore: round6(totalRrf),
      topRankBonus,
      matchedChunkCount: 1,
      explain: {
        rrfRank: 0,
        baseScore: round6(acc.baseScore),
        topRankBonus,
        totalRrfScore: round6(totalRrf),
        normalizedScore: round4(normalizedScore),
        contributions: acc.contributions,
      },
    });
  }

  results.sort((a, b) => {
    if (b.rrfScore !== a.rrfScore) {
      return b.rrfScore - a.rrfScore;
    }
    return a.id.localeCompare(b.id);
  });

  for (let i = 0; i < results.length; i += 1) {
    results[i]!.explain.rrfRank = i + 1;
  }

  return results;
}

/**
 * QMD position-aware reranker blend (ready for optional cross-encoder reranking):
 * - RRF rank 1-3: 75% RRF / 25% reranker (protects obvious exact matches)
 * - RRF rank 4-10: 60% RRF / 40% reranker
 * - RRF rank 11+: 40% RRF / 60% reranker (rescues buried semantic matches)
 */
export function blendWithReranker(
  fused: readonly FusedCandidate[],
  rerankScores: ReadonlyMap<string, number>,
): FusedCandidate[] {
  const blended = fused.map((item, idx) => {
    const rerank = rerankScores.get(item.id);
    if (rerank === undefined || !Number.isFinite(rerank)) {
      return item;
    }
    const clampedRerank = clamp01(rerank);
    const rrfWeight = idx < 3 ? 0.75 : idx < 10 ? 0.6 : 0.4;
    const score = round4(
      rrfWeight * item.score + (1 - rrfWeight) * clampedRerank,
    );
    return {
      ...item,
      score,
      explain: {
        ...item.explain,
        rerankScore: round4(clampedRerank),
        rrfWeight,
      },
    };
  });

  blended.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return b.rrfScore - a.rrfScore;
  });

  return blended;
}

/** Keep at most `maxPerSource` chunks per document while recording total matched chunks. */
export function collapseBySource(
  candidates: readonly FusedCandidate[],
  maxPerSource = 1,
): FusedCandidate[] {
  const cap = Math.max(1, maxPerSource);
  const totalBySource = new Map<string, number>();
  for (const candidate of candidates) {
    totalBySource.set(
      candidate.sourceKey,
      (totalBySource.get(candidate.sourceKey) ?? 0) + 1,
    );
  }

  const keptBySource = new Map<string, number>();
  const collapsed: FusedCandidate[] = [];
  for (const candidate of candidates) {
    const kept = keptBySource.get(candidate.sourceKey) ?? 0;
    if (kept >= cap) {
      continue;
    }
    keptBySource.set(candidate.sourceKey, kept + 1);
    collapsed.push({
      ...candidate,
      matchedChunkCount: totalBySource.get(candidate.sourceKey) ?? 1,
    });
  }
  return collapsed;
}

/** Extract a concise snippet centered around query term hits (or clean opening prose). */
export function extractSearchSnippet(
  text: string,
  queries: readonly string[],
  maxLength = 220,
): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLength) {
    return clean;
  }

  const terms = Array.from(
    new Set(
      queries
        .join(" ")
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((term) => term.length >= 3),
    ),
  );

  let bestStart = 0;
  let bestHits = -1;

  if (terms.length > 0) {
    const lower = clean.toLowerCase();
    const step = 40;
    for (let offset = 0; offset < clean.length; offset += step) {
      const windowSlice = lower.slice(offset, offset + maxLength);
      let hits = 0;
      for (const term of terms) {
        if (windowSlice.includes(term)) {
          hits += 1;
        }
      }
      if (hits > bestHits) {
        bestHits = hits;
        bestStart = offset;
      }
      if (offset + maxLength >= clean.length) {
        break;
      }
    }
  }

  if (bestStart > 0) {
    const prevSpace = clean.lastIndexOf(" ", bestStart);
    bestStart = prevSpace >= 0 ? prevSpace + 1 : bestStart;
  }

  const rawEnd = Math.min(clean.length, bestStart + maxLength);
  let end = rawEnd;
  if (rawEnd < clean.length) {
    const lastSpace = clean.lastIndexOf(" ", rawEnd);
    if (lastSpace > bestStart + Math.floor(maxLength * 0.5)) {
      end = lastSpace;
    }
  }

  const prefix = bestStart > 0 ? "…" : "";
  const suffix = end < clean.length ? "…" : "";
  return `${prefix}${clean.slice(bestStart, end).trim()}${suffix}`;
}

export type ProvenanceContextInput = {
  collection: SearchCollection;
  sourceLabel?: string;
  author?: string;
  heading?: string;
  readProgress?: number;
  highlightCount?: number;
  highlightColor?: string;
  briefFormat?: string;
  magazineIssueNumber?: number;
};

/** Build a compact QMD-style provenance context string so LLMs can weigh result authority. */
export function formatProvenanceContext(input: ProvenanceContextInput): string {
  const parts: string[] = [];

  switch (input.collection) {
    case "saved":
      parts.push("Saved article");
      break;
    case "bookmark":
      parts.push("X bookmark");
      break;
    case "brief":
      parts.push(
        input.briefFormat ? `Research brief (${input.briefFormat})` : "Research brief",
      );
      break;
    case "magazine":
      parts.push(
        typeof input.magazineIssueNumber === "number"
          ? `Magazine Issue ${String(input.magazineIssueNumber).padStart(2, "0")}`
          : "Magazine essay",
      );
      break;
    case "highlight":
      parts.push(
        input.highlightColor ? `Highlight (${input.highlightColor})` : "Highlight",
      );
      break;
  }

  if (input.sourceLabel?.trim()) {
    parts.push(input.sourceLabel.trim());
  }
  if (input.author?.trim() && input.author.trim() !== input.sourceLabel?.trim()) {
    parts.push(input.author.trim());
  }
  if (input.heading?.trim()) {
    parts.push(`§ ${input.heading.trim()}`);
  }
  if (input.collection !== "highlight") {
    if (typeof input.readProgress === "number" && input.readProgress >= 80) {
      parts.push("finished");
    } else if (typeof input.readProgress === "number" && input.readProgress > 0) {
      parts.push(`read ${Math.round(input.readProgress)}%`);
    }
    if (typeof input.highlightCount === "number" && input.highlightCount > 0) {
      parts.push(
        `${input.highlightCount} ${input.highlightCount === 1 ? "highlight" : "highlights"}`,
      );
    }
  }

  return parts.join(" · ");
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}
