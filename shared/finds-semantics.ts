import { createOpenAI } from "@ai-sdk/openai";
import { embedMany } from "ai";
import {
  cosineSimilarity,
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MODEL,
  meanPoolNormalize,
} from "./content-chunker";
import { isKnownAggregatorHost } from "./settings";

const EMBED_BATCH_SIZE = 64;

export const STORY_DEDUP_THRESHOLD = 0.78;
export const REHASH_SIMILARITY_THRESHOLD = 0.74;
export const REHASH_SOFT_THRESHOLD = 0.7;
export const FOLLOW_UP_MIN_SIMILARITY = 0.46;
export const FOLLOW_UP_MAX_SIMILARITY = 0.73;
export const FOLLOW_UP_NOTE_MIN_SIMILARITY = 0.48;
export const NEGATIVE_PENALTY_START = 0.6;
export const NEGATIVE_PENALTY_FULL = 0.78;
export const MUTED_TOPIC_PENALTY_START = 0.45;
export const MUTED_TOPIC_PENALTY_FULL = 0.62;
export const NEGATIVE_PENALTY_MAX = 0.38;
export const INTERMEDIATE_NOVELTY_MIN = 0.3;
export const INTERMEDIATE_NOVELTY_MAX = 0.44;
export const TOPIC_MERGE_THRESHOLD = 0.74;
export const TASTE_CLUSTER_THRESHOLD = 0.72;
export const MAX_TASTE_CLUSTERS = 16;
export const SEMANTIC_LLM_POOL_SIZE = 50;
export const SEMANTIC_WILDCARD_SLOTS = 10;
export const MMR_DEFAULT_LAMBDA = 0.78;
const MIN_STORY_CLUSTER_TITLE_CHARS = 18;

export type SemanticEmbedFn = (values: string[]) => Promise<number[][]>;

export type TasteAnchor = {
  id: string;
  kind: "highlight" | "finished" | "saved";
  title: string;
  weight: number;
  embedding: number[];
  createdAt?: number;
  isRecentRead?: boolean;
};

export type NegativeAnchor = {
  id: string;
  kind: "dismissed_find" | "dismissed_brief" | "muted_topic";
  text?: string;
  embedding?: number[];
};

export type SemanticTasteProfile = {
  findVotes?: Array<{ vote: "up" | "down"; text: string }>;
  positiveAnchors: TasteAnchor[];
  negativeAnchors: NegativeAnchor[];
};

export type FollowUpMatch = {
  title: string;
  kind: "highlight" | "article";
  score: number;
};

export type CandidateSemanticSignals = {
  voteAdjustment?: number;
  tasteSimilarity: number;
  negativeSimilarity: number;
  negativePenalty: number;
  rehashSimilarity: number;
  isRehash: boolean;
  rehashPenalty: number;
  followUpMatch?: FollowUpMatch;
  isIntermediateNovelty: boolean;
  storyClusterSize: number;
};

/** Batched OpenAI embedding call with graceful empty handling. */
export async function embedTextsWithOpenAi(
  apiKey: string,
  values: string[],
): Promise<number[][]> {
  if (!apiKey.trim() || values.length === 0) {
    return [];
  }
  if (typeof embedMany !== "function") {
    return [];
  }
  const openai = createOpenAI({ apiKey });
  if (typeof openai.embedding !== "function") {
    return [];
  }
  const model = openai.embedding(EMBEDDING_MODEL);
  const vectors: number[][] = [];

  for (let i = 0; i < values.length; i += EMBED_BATCH_SIZE) {
    const batch = values.slice(i, i + EMBED_BATCH_SIZE);
    const { embeddings } = await embedMany({
      model,
      values: batch,
      providerOptions: {
        openai: { dimensions: EMBEDDING_DIMENSIONS },
      },
    });
    for (const embedding of embeddings) {
      vectors.push(embedding);
    }
  }
  return vectors;
}

export function formatCandidateForEmbedding(candidate: {
  title: string;
  excerpt?: string;
  host?: string;
}): string {
  const title = candidate.title.replace(/\s+/g, " ").trim();
  const excerpt = candidate.excerpt?.replace(/\s+/g, " ").trim() ?? "";
  if (excerpt) {
    return `${title}\n${excerpt}`.slice(0, 360);
  }
  return title.slice(0, 240);
}

/**
 * Compress positive taste anchors into distinct multi-anchor clusters so one
 * multi-article rabbit hole does not drown out the user's secondary interests.
 * Highlights are kept high-priority and cluster centroids are L2-normalized.
 */
export function compressPositiveAnchors(
  anchors: readonly TasteAnchor[],
  options?: {
    clusterThreshold?: number;
    maxAnchors?: number;
  },
): TasteAnchor[] {
  const threshold = options?.clusterThreshold ?? TASTE_CLUSTER_THRESHOLD;
  const maxAnchors = options?.maxAnchors ?? MAX_TASTE_CLUSTERS;

  const valid = anchors
    .filter((anchor) => anchor.embedding.length > 0)
    .sort((a, b) => {
      if (b.weight !== a.weight) {
        return b.weight - a.weight;
      }
      return (b.createdAt ?? 0) - (a.createdAt ?? 0);
    });

  if (valid.length <= 1) {
    return [...valid];
  }

  type Cluster = {
    representative: TasteAnchor;
    vectors: number[][];
    centroid: number[];
    maxWeight: number;
    count: number;
  };

  const clusters: Cluster[] = [];

  for (const anchor of valid) {
    let bestCluster: Cluster | null = null;
    let bestSim = -1;

    for (const cluster of clusters) {
      const sim = cosineSimilarity(anchor.embedding, cluster.centroid);
      if (sim >= threshold && sim > bestSim) {
        bestSim = sim;
        bestCluster = cluster;
      }
    }

    if (bestCluster) {
      bestCluster.vectors.push(anchor.embedding);
      bestCluster.centroid = meanPoolNormalize(bestCluster.vectors);
      bestCluster.count += 1;
      if (anchor.weight > bestCluster.maxWeight) {
        bestCluster.maxWeight = anchor.weight;
        bestCluster.representative = anchor;
      }
    } else if (clusters.length < maxAnchors) {
      clusters.push({
        representative: anchor,
        vectors: [anchor.embedding],
        centroid: anchor.embedding,
        maxWeight: anchor.weight,
        count: 1,
      });
    }
  }

  return clusters.map((cluster) => ({
    ...cluster.representative,
    weight: Math.min(1.4, cluster.maxWeight + Math.min(0.15, (cluster.count - 1) * 0.04)),
    embedding: cluster.centroid,
  }));
}

type ClusterableCandidate = {
  url: string;
  title: string;
  host: string;
  excerpt?: string;
  publishedAt?: number;
  sourceUrl?: string;
  sourceUrls?: string[];
  sourceRank?: number;
  fromFeed?: boolean;
  fromExaSearch?: boolean;
  discoveryKind?: "core" | "adjacent";
  discoveryNote?: string;
};

function bareHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, "").trim();
}

function primarySourceScore(
  candidate: ClusterableCandidate,
  learnedSourceUrls: Set<string>,
  hostAffinity?: Record<string, number>,
): number {
  const host = bareHost(candidate.host);
  let score = 0;

  if (!isKnownAggregatorHost(host)) {
    score += 3;
  }
  const isLearnedOnly =
    Boolean(candidate.sourceUrl) && learnedSourceUrls.has(candidate.sourceUrl!);
  if (candidate.sourceUrl && !isLearnedOnly) {
    score += 2.2;
  } else if (!isLearnedOnly) {
    score += 1.0;
  }
  if (candidate.fromFeed) {
    score += 1.2;
  }
  if (candidate.publishedAt !== undefined) {
    score += 0.6;
  }
  if (candidate.excerpt && candidate.excerpt.length >= 60) {
    score += 0.7;
  }
  if (candidate.title.length >= 20) {
    score += 0.3;
  }
  const affinity = hostAffinity?.[host] ?? 0;
  if (Number.isFinite(affinity) && affinity !== 0) {
    score += Math.tanh(affinity / 3) * 1.5;
  }
  return score;
}

/**
 * Group cross-source duplicate coverage of the same story (cosine >= 0.84),
 * keep the strongest primary source, and merge distinct sourceUrls so
 * crossSourceBonus reflects true multi-source story coverage.
 */
export function clusterStoryDuplicates<T extends ClusterableCandidate>(
  candidates: readonly T[],
  embeddings: readonly number[][],
  options?: {
    threshold?: number;
    learnedSourceUrls?: Set<string>;
    hostAffinity?: Record<string, number>;
  },
): {
  candidates: Array<T & { sourceUrls?: string[]; storyClusterSize: number }>;
  embeddings: number[][];
} {
  if (candidates.length === 0 || embeddings.length !== candidates.length) {
    return {
      candidates: candidates.map((c) => ({ ...c, storyClusterSize: 1 })),
      embeddings: embeddings.map((e) => [...e]),
    };
  }

  const threshold = options?.threshold ?? STORY_DEDUP_THRESHOLD;
  const learned = options?.learnedSourceUrls ?? new Set<string>();
  const affinity = options?.hostAffinity;

  type StoryCluster = {
    indices: number[];
    centroid: number[];
  };

  const clusters: StoryCluster[] = [];

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]!;
    const vector = embeddings[i]!;
    const canCluster =
      vector.length > 0 &&
      candidate.title.trim().length >= MIN_STORY_CLUSTER_TITLE_CHARS;
    if (!canCluster) {
      clusters.push({ indices: [i], centroid: [] });
      continue;
    }

    let matched: StoryCluster | null = null;
    let bestSim = -1;
    for (const cluster of clusters) {
      if (cluster.centroid.length === 0) {
        continue;
      }
      const sim = cosineSimilarity(vector, cluster.centroid);
      if (sim >= threshold && sim > bestSim) {
        bestSim = sim;
        matched = cluster;
      }
    }

    if (matched) {
      matched.indices.push(i);
      matched.centroid = meanPoolNormalize(
        matched.indices.map((idx) => embeddings[idx]!),
      );
    } else {
      clusters.push({ indices: [i], centroid: vector });
    }
  }

  const dedupedCandidates: Array<T & { storyClusterSize: number }> = [];
  const dedupedEmbeddings: number[][] = [];

  for (const cluster of clusters) {
    if (cluster.indices.length === 1) {
      const idx = cluster.indices[0]!;
      dedupedCandidates.push({
        ...candidates[idx]!,
        storyClusterSize: 1,
      });
      dedupedEmbeddings.push(embeddings[idx]!);
      continue;
    }

    // Pick the strongest primary source in the cluster.
    let bestIdx = cluster.indices[0]!;
    let bestScore = primarySourceScore(candidates[bestIdx]!, learned, affinity);
    for (let k = 1; k < cluster.indices.length; k += 1) {
      const idx = cluster.indices[k]!;
      const score = primarySourceScore(candidates[idx]!, learned, affinity);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    }

    const primary = candidates[bestIdx]!;
    const mergedSourceUrls = new Set<string>();
    const distinctHosts = new Set<string>();
    let anyFromFeed = Boolean(primary.fromFeed);
    let anyFromExa = Boolean(primary.fromExaSearch);
    let bestExcerpt = primary.excerpt;
    let earliestOrBestPub = primary.publishedAt;
    let anyCore = primary.discoveryKind === "core";
    let mergedRank = primary.sourceRank;

    for (const idx of cluster.indices) {
      const member = candidates[idx]!;
      const memberSources =
        member.sourceUrls ?? (member.sourceUrl ? [member.sourceUrl] : []);
      for (const s of memberSources) {
        mergedSourceUrls.add(s);
      }
      distinctHosts.add(bareHost(member.host));
      if (member.fromFeed) {
        anyFromFeed = true;
      }
      if (member.fromExaSearch) {
        anyFromExa = true;
      }
      if (!bestExcerpt && member.excerpt) {
        bestExcerpt = member.excerpt;
      }
      if (earliestOrBestPub === undefined && member.publishedAt !== undefined) {
        earliestOrBestPub = member.publishedAt;
      }
      if (member.discoveryKind === "core" || member.discoveryKind === undefined) {
        anyCore = true;
      }
      if (
        member.sourceRank !== undefined &&
        (mergedRank === undefined || member.sourceRank < mergedRank)
      ) {
        mergedRank = member.sourceRank;
      }
    }

    const sourceUrlsArr = Array.from(mergedSourceUrls);
    // Distinct coverage count counts distinct source feeds OR distinct publishing hosts.
    const storyClusterSize = Math.max(
      1,
      Math.max(sourceUrlsArr.length, distinctHosts.size),
    );

    dedupedCandidates.push({
      ...primary,
      ...(bestExcerpt ? { excerpt: bestExcerpt } : {}),
      ...(earliestOrBestPub !== undefined
        ? { publishedAt: earliestOrBestPub }
        : {}),
      ...(sourceUrlsArr.length > 0 ? { sourceUrls: sourceUrlsArr } : {}),
      ...(mergedRank !== undefined ? { sourceRank: mergedRank } : {}),
      fromFeed: anyFromFeed,
      fromExaSearch: anyFromExa,
      ...(anyCore && primary.discoveryKind === "adjacent"
        ? { discoveryKind: "core" as const, discoveryNote: undefined }
        : {}),
      storyClusterSize,
    });
    dedupedEmbeddings.push(embeddings[bestIdx]!);
  }

  return {
    candidates: dedupedCandidates,
    embeddings: dedupedEmbeddings,
  };
}

export type ResolvedNegativeVector = {
  kind: NegativeAnchor["kind"];
  embedding: readonly number[];
};

/**
 * Evaluate one candidate vector against the user's positive taste anchors,
 * negative feedback vectors (dismissed finds/briefs + muted topics), and recent
 * reads/highlights for rehash suppression and grounded follow-up notes.
 */
export function scoreCandidateSemantics(
  vector: readonly number[],
  profile: {
    positiveAnchors: readonly TasteAnchor[];
    recentDocs: readonly TasteAnchor[];
    votes?: ReadonlyArray<{ vote: "up" | "down"; embedding: number[] }>;
    negativeVectors: ReadonlyArray<readonly number[] | ResolvedNegativeVector>;
  },
  storyClusterSize = 1,
): CandidateSemanticSignals {
  if (vector.length === 0) {
    return {
      tasteSimilarity: 0,
      negativeSimilarity: 0,
      negativePenalty: 0,
      rehashSimilarity: 0,
      isRehash: false,
      rehashPenalty: 0,
      isIntermediateNovelty: false,
      storyClusterSize,
    };
  }

  // Votes influence related stories only. Bound the strongest match on each
  // side so repeated votes cannot swamp relevance or punish a whole publisher.
  let up = 0;
  let down = 0;
  for (const { vote, embedding } of profile.votes ?? []) {
    if (embedding.length !== vector.length) continue;
    const similarity = cosineSimilarity(vector, embedding);
    const strength = Math.min(1, Math.max(0, (similarity - 0.45) / 0.35));
    if (vote === "up") up = Math.max(up, strength);
    else down = Math.max(down, strength);
  }

  // 1. Multi-anchor positive taste score: best matching anchor (so unrelated
  //    interests never dilute a match) + a small bonus when a second anchor bridges too.
  const rawSims: Array<{ sim: number; weighted: number }> = [];
  for (const anchor of profile.positiveAnchors) {
    if (anchor.embedding.length !== vector.length) {
      continue;
    }
    const sim = Math.max(0, cosineSimilarity(vector, anchor.embedding));
    const boost = Math.min(1.12, Math.max(0.92, 0.92 + anchor.weight * 0.12));
    rawSims.push({ sim, weighted: Math.min(1, sim * boost) });
  }
  rawSims.sort((a, b) => b.weighted - a.weighted);

  const maxRawSim = rawSims.reduce((max, entry) => Math.max(max, entry.sim), 0);
  const secondSim = rawSims[1]?.sim ?? 0;
  const bridgeBonus =
    secondSim > 0.35 ? Math.min(0.06, (secondSim - 0.35) * 0.15) : 0;
  const tasteSimilarity =
    rawSims.length === 0
      ? 0
      : Math.min(1, rawSims[0]!.weighted + bridgeBonus);

  // 2. Negative feedback similarity & smooth penalty (calibrated separately for
  //    short muted topic labels vs full dismissed article/brief vectors).
  let negativeSimilarity = 0;
  let negativePenalty = 0;
  for (const entry of profile.negativeVectors) {
    const negVec = Array.isArray(entry)
      ? (entry as readonly number[])
      : (entry as ResolvedNegativeVector).embedding;
    const kind: NegativeAnchor["kind"] = Array.isArray(entry)
      ? "dismissed_find"
      : (entry as ResolvedNegativeVector).kind;
    if (negVec.length !== vector.length) {
      continue;
    }
    const sim = cosineSimilarity(vector, negVec);
    if (sim > negativeSimilarity) {
      negativeSimilarity = sim;
    }
    const start =
      kind === "muted_topic"
        ? MUTED_TOPIC_PENALTY_START
        : NEGATIVE_PENALTY_START;
    const full =
      kind === "muted_topic"
        ? MUTED_TOPIC_PENALTY_FULL
        : NEGATIVE_PENALTY_FULL;
    if (sim >= start) {
      const ratio = Math.min(1, (sim - start) / (full - start));
      const penalty = Number((ratio * NEGATIVE_PENALTY_MAX).toFixed(4));
      if (penalty > negativePenalty) {
        negativePenalty = penalty;
      }
    }
  }

  // 3. Recent library comparison: rehash suppression (>= 0.74) & grounded follow-ups (0.46-0.73).
  let rehashSimilarity = 0;
  let bestFollowUp: FollowUpMatch | undefined;
  let bestFollowUpRank = -1;

  for (const doc of profile.recentDocs) {
    if (doc.embedding.length !== vector.length) {
      continue;
    }
    const sim = cosineSimilarity(vector, doc.embedding);
    if (sim > rehashSimilarity) {
      rehashSimilarity = sim;
    }
    if (sim >= FOLLOW_UP_MIN_SIMILARITY && sim <= FOLLOW_UP_MAX_SIMILARITY) {
      const kind: "highlight" | "article" =
        doc.kind === "highlight" ? "highlight" : "article";
      const rankScore = sim + (kind === "highlight" ? 0.03 : 0);
      if (rankScore > bestFollowUpRank) {
        bestFollowUpRank = rankScore;
        bestFollowUp = {
          title: doc.title,
          kind,
          score: Number(sim.toFixed(4)),
        };
      }
    }
  }

  const isRehash = rehashSimilarity >= REHASH_SIMILARITY_THRESHOLD;
  let rehashPenalty = 0;
  if (isRehash) {
    rehashPenalty = 0.38;
  } else if (rehashSimilarity >= REHASH_SOFT_THRESHOLD) {
    const ratio =
      (rehashSimilarity - REHASH_SOFT_THRESHOLD) /
      (REHASH_SIMILARITY_THRESHOLD - REHASH_SOFT_THRESHOLD);
    rehashPenalty = Number((0.12 + ratio * 0.14).toFixed(4));
  }

  const followUpMatch = isRehash ? undefined : bestFollowUp;

  // 4. Intermediate-novelty sweet spot (0.30 - 0.44 cosine to nearest anchor) for adjacent exploration.
  const isIntermediateNovelty =
    profile.positiveAnchors.length > 0 &&
    maxRawSim >= INTERMEDIATE_NOVELTY_MIN &&
    maxRawSim <= INTERMEDIATE_NOVELTY_MAX &&
    negativePenalty === 0 &&
    !isRehash;

  return {
    ...(up !== down ? { voteAdjustment: (up - down) * 0.12 } : {}),
    tasteSimilarity: Number(tasteSimilarity.toFixed(4)),
    negativeSimilarity: Number(negativeSimilarity.toFixed(4)),
    negativePenalty,
    rehashSimilarity: Number(rehashSimilarity.toFixed(4)),
    isRehash,
    rehashPenalty,
    ...(followUpMatch ? { followUpMatch } : {}),
    isIntermediateNovelty,
    storyClusterSize,
  };
}

export function formatFollowUpNote(match: FollowUpMatch): string {
  const cleanTitle = match.title.replace(/\s+/g, " ").trim();
  if (!cleanTitle) {
    return match.kind === "highlight"
      ? "Connects to a highlight"
      : "Follows up on your reading";
  }
  const maxTitleLen = match.kind === "highlight" ? 64 : 78;
  const shortened =
    cleanTitle.length > maxTitleLen
      ? `${cleanTitle.slice(0, maxTitleLen - 1).trimEnd()}…`
      : cleanTitle;
  return match.kind === "highlight"
    ? `Connects to your highlight in "${shortened}"`
    : `Follows up on "${shortened}"`;
}

/**
 * Pre-rank the full 200-400 candidate pool semantically before LLM judging:
 * - Preserves per-source fairness (guarantees representation from manual sources)
 * - Reserves ~8-10 serendipity / intermediate-novelty wildcards
 * - Fills the remaining ~40 slots with the highest taste+freshness+cross-source scores
 * Result fits cleanly into a single gpt-5.4-mini batch (default 50 candidates).
 */
export function selectLlmCandidatesSemantic<
  T extends {
    url: string;
    sourceUrl?: string;
    sourceUrls?: string[];
    publishedAt?: number;
    discoveryKind?: "core" | "adjacent";
  },
>(args: {
  candidates: readonly T[];
  signalsByUrl: ReadonlyMap<string, CandidateSemanticSignals>;
  manualSourceUrls: ReadonlySet<string>;
  learnedSourceUrls?: ReadonlySet<string>;
  computeFreshness: (publishedAt: number | undefined, now: number) => number;
  now: number;
  maxCandidates?: number;
  wildcardSlots?: number;
}): T[] {
  const maxCandidates = args.maxCandidates ?? SEMANTIC_LLM_POOL_SIZE;
  if (args.candidates.length <= maxCandidates) {
    return [...args.candidates];
  }

  const wildcardTarget = Math.min(
    args.wildcardSlots ?? SEMANTIC_WILDCARD_SLOTS,
    Math.floor(maxCandidates * 0.25),
  );
  const learned = args.learnedSourceUrls ?? new Set<string>();

  type Entry = {
    candidate: T;
    signals: CandidateSemanticSignals | undefined;
    freshness: number;
    preScore: number;
    isWildcard: boolean;
    isLearned: boolean;
  };

  const entries: Entry[] = args.candidates.map((candidate) => {
    const signals = args.signalsByUrl.get(candidate.url);
    const freshness = args.computeFreshness(candidate.publishedAt, args.now);
    const taste = signals?.tasteSimilarity ?? 0;
    const crossBoost =
      (signals?.storyClusterSize ?? 1) >= 2
        ? Math.min(0.14, ((signals?.storyClusterSize ?? 1) - 1) * 0.07)
        : 0;
    const followBoost = signals?.followUpMatch ? 0.06 : 0;
    const penalty =
      (signals?.negativePenalty ?? 0) + (signals?.rehashPenalty ?? 0);
    const preScore = taste * 0.58 + freshness * 0.26 + crossBoost + followBoost
      + (signals?.voteAdjustment ?? 0) - penalty;

    const isLearned =
      Boolean(candidate.sourceUrl) &&
      learned.has(candidate.sourceUrl!) &&
      !args.manualSourceUrls.has(candidate.sourceUrl!);
    const isWildcard =
      candidate.discoveryKind === "adjacent" ||
      Boolean(signals?.isIntermediateNovelty);

    return {
      candidate,
      signals,
      freshness,
      preScore,
      isWildcard,
      isLearned,
    };
  });

  const sortedByScore = [...entries].sort((a, b) => {
    if (b.preScore !== a.preScore) {
      return b.preScore - a.preScore;
    }
    return (b.candidate.publishedAt ?? 0) - (a.candidate.publishedAt ?? 0);
  });

  const selected: T[] = [];
  const pickedUrls = new Set<string>();
  const sourceCounts = new Map<string, number>();

  const take = (entry: Entry): boolean => {
    if (selected.length >= maxCandidates || pickedUrls.has(entry.candidate.url)) {
      return false;
    }
    pickedUrls.add(entry.candidate.url);
    if (entry.candidate.sourceUrl) {
      sourceCounts.set(
        entry.candidate.sourceUrl,
        (sourceCounts.get(entry.candidate.sourceUrl) ?? 0) + 1,
      );
    }
    selected.push(entry.candidate);
    return true;
  };

  // Phase 1: Ensure every manual source with non-negative/non-rehash candidates gets at least 1 slot.
  const guaranteedPerManual =
    args.manualSourceUrls.size > 0 && args.manualSourceUrls.size <= 10 ? 2 : 1;
  for (let round = 0; round < guaranteedPerManual; round += 1) {
    for (const sourceUrl of args.manualSourceUrls) {
      if (selected.length >= maxCandidates - wildcardTarget) {
        break;
      }
      const match = sortedByScore.find(
        (entry) =>
          entry.candidate.sourceUrl === sourceUrl &&
          !pickedUrls.has(entry.candidate.url) &&
          !entry.signals?.isRehash &&
          (entry.signals?.negativePenalty ?? 0) < 0.25,
      );
      if (match) {
        take(match);
      }
    }
  }

  // Phase 2: Reserve wildcard / serendipity slots (intermediate novelty 0.45-0.65 & adjacent).
  const wildcardPool = entries
    .filter(
      (entry) =>
        entry.isWildcard &&
        !pickedUrls.has(entry.candidate.url) &&
        !entry.signals?.isRehash &&
        (entry.signals?.negativePenalty ?? 0) < 0.2,
    )
    .sort((a, b) => {
      // Favor explicit adjacent + closeness to the center of the novelty band (0.37) + freshness.
      const centerDistA = Math.abs((a.signals?.tasteSimilarity ?? 0.37) - 0.37);
      const centerDistB = Math.abs((b.signals?.tasteSimilarity ?? 0.37) - 0.37);
      const scoreA =
        (a.candidate.discoveryKind === "adjacent" ? 0.15 : 0) +
        (0.2 - centerDistA) +
        a.freshness * 0.25;
      const scoreB =
        (b.candidate.discoveryKind === "adjacent" ? 0.15 : 0) +
        (0.2 - centerDistB) +
        b.freshness * 0.25;
      return scoreB - scoreA;
    });

  let wildcardsPicked = 0;
  for (const entry of wildcardPool) {
    if (wildcardsPicked >= wildcardTarget || selected.length >= maxCandidates) {
      break;
    }
    if (take(entry)) {
      wildcardsPicked += 1;
    }
  }

  // Phase 3: Fill remaining slots by pre-rank score with a soft per-source cap.
  const softSourceCap = Math.max(6, Math.ceil(maxCandidates / 4));
  const softLearnedCap = Math.max(4, Math.ceil(maxCandidates / 8));
  let learnedPicked = 0;

  for (const entry of sortedByScore) {
    if (selected.length >= maxCandidates) {
      break;
    }
    if (pickedUrls.has(entry.candidate.url)) {
      continue;
    }
    if (entry.isLearned && learnedPicked >= softLearnedCap) {
      continue;
    }
    if (
      entry.candidate.sourceUrl &&
      (sourceCounts.get(entry.candidate.sourceUrl) ?? 0) >= softSourceCap
    ) {
      continue;
    }
    if (take(entry) && entry.isLearned) {
      learnedPicked += 1;
    }
  }

  // Phase 4: Backfill any remaining capacity if caps left spare slots.
  for (const entry of sortedByScore) {
    if (selected.length >= maxCandidates) {
      break;
    }
    take(entry);
  }

  return selected;
}

/**
 * Greedy Maximal Marginal Relevance selection over already-scored candidates:
 * balances relevance against maximum cosine similarity to already-picked finds.
 */
export function selectWithMmr<T>(args: {
  candidates: readonly T[];
  alreadyPickedVectors: readonly number[][];
  getVector: (item: T) => number[] | undefined;
  getScore: (item: T) => number;
  canTake: (item: T) => boolean;
  take: (item: T) => void;
  maxPick: number;
  lambda?: number;
}): number {
  const lambda = args.lambda ?? MMR_DEFAULT_LAMBDA;
  const pickedVectors: number[][] = args.alreadyPickedVectors.filter(
    (vec) => vec.length > 0,
  );
  let pickedCount = 0;

  while (pickedCount < args.maxPick) {
    let bestItem: T | null = null;
    let bestMmr = -Infinity;
    let bestRawScore = -Infinity;

    for (const item of args.candidates) {
      if (!args.canTake(item)) {
        continue;
      }
      const rawScore = args.getScore(item);
      const vector = args.getVector(item);
      let maxSim = 0;
      if (vector && vector.length > 0 && pickedVectors.length > 0) {
        for (const picked of pickedVectors) {
          if (picked.length === vector.length) {
            const sim = cosineSimilarity(vector, picked);
            if (sim > maxSim) {
              maxSim = sim;
            }
          }
        }
      }

      const mmr =
        pickedVectors.length > 0 && vector && vector.length > 0
          ? lambda * rawScore - (1 - lambda) * Math.max(0, maxSim)
          : rawScore;

      if (
        mmr > bestMmr ||
        (mmr === bestMmr && rawScore > bestRawScore)
      ) {
        bestMmr = mmr;
        bestRawScore = rawScore;
        bestItem = item;
      }
    }

    if (!bestItem) {
      break;
    }

    args.take(bestItem);
    const vec = args.getVector(bestItem);
    if (vec && vec.length > 0) {
      pickedVectors.push(vec);
    }
    pickedCount += 1;
  }

  return pickedCount;
}

/**
 * Pick `maxSeeds` articles from distinct embedding clusters using farthest-first
 * selection (minimizing max cosine similarity to already-chosen seeds).
 */
export function selectDiverseSeedsByEmbedding<
  T extends { url: string; embedding?: readonly number[] },
>(seeds: readonly T[], maxSeeds: number): T[] {
  if (maxSeeds <= 0 || seeds.length === 0) {
    return [];
  }
  if (seeds.length <= maxSeeds) {
    return [...seeds];
  }

  const withVectors = seeds.filter(
    (seed) => seed.embedding && seed.embedding.length > 0,
  );
  if (withVectors.length < 2) {
    return seeds.slice(0, maxSeeds);
  }

  const selected: T[] = [seeds[0]!];
  const selectedUrls = new Set<string>([seeds[0]!.url]);

  while (selected.length < maxSeeds) {
    let bestSeed: T | null = null;
    let bestObjective = -Infinity;

    for (let i = 0; i < seeds.length; i += 1) {
      const candidate = seeds[i]!;
      if (selectedUrls.has(candidate.url)) {
        continue;
      }
      const vec = candidate.embedding;
      // Mild recency/priority preference (earlier in list = slightly higher).
      const priorityBonus = ((seeds.length - i) / seeds.length) * 0.08;

      if (!vec || vec.length === 0) {
        const fallbackScore = 0.25 + priorityBonus;
        if (fallbackScore > bestObjective) {
          bestObjective = fallbackScore;
          bestSeed = candidate;
        }
        continue;
      }

      let maxSim = -1;
      for (const chosen of selected) {
        if (chosen.embedding && chosen.embedding.length === vec.length) {
          const sim = cosineSimilarity(vec, chosen.embedding);
          if (sim > maxSim) {
            maxSim = sim;
          }
        }
      }
      // Distance = 1 - maxSim (higher means more distinct cluster).
      const distance = maxSim < 0 ? 0.5 : 1 - Math.max(0, maxSim);
      const objective = distance + priorityBonus;
      if (objective > bestObjective) {
        bestObjective = objective;
        bestSeed = candidate;
      }
    }

    if (!bestSeed) {
      break;
    }
    selected.push(bestSeed);
    selectedUrls.add(bestSeed.url);
  }

  return selected;
}

/**
 * Pick the 2-3 chunks closest to an article's document centroid so interest
 * extraction classifies from the core body rather than only a 220-char excerpt.
 */
export function pickRepresentativeChunks(
  chunks: ReadonlyArray<{
    text: string;
    heading?: string;
    embedding: readonly number[];
  }>,
  docEmbedding: readonly number[],
  options?: {
    maxChunks?: number;
    maxCharsPerChunk?: number;
  },
): string[] {
  const maxChunks = options?.maxChunks ?? 2;
  const maxChars = options?.maxCharsPerChunk ?? 320;
  if (chunks.length === 0 || docEmbedding.length === 0 || maxChunks <= 0) {
    return [];
  }

  const scored = chunks
    .filter(
      (chunk) =>
        chunk.text.trim().length > 0 &&
        chunk.embedding.length === docEmbedding.length,
    )
    .map((chunk) => ({
      chunk,
      sim: cosineSimilarity(chunk.embedding, docEmbedding),
    }))
    .sort((a, b) => b.sim - a.sim);

  const chosen: Array<{ text: string; heading?: string; embedding: readonly number[] }> = [];
  for (const entry of scored) {
    if (chosen.length >= maxChunks) {
      break;
    }
    const tooRedundant = chosen.some(
      (picked) => cosineSimilarity(entry.chunk.embedding, picked.embedding) > 0.9,
    );
    if (tooRedundant) {
      continue;
    }
    chosen.push(entry.chunk);
  }

  return chosen.map((chunk) => {
    const cleanText = chunk.text.replace(/\s+/g, " ").trim();
    const prefix = chunk.heading?.trim() ? `[${chunk.heading.trim()}] ` : "";
    const combined = `${prefix}${cleanText}`;
    return combined.length > maxChars
      ? `${combined.slice(0, maxChars - 1).trimEnd()}…`
      : combined;
  });
}

/**
 * Canonicalize extracted topic labels against existing topics (and within the
 * same batch) using cosine similarity >= threshold (default 0.86), preventing
 * near-synonyms like "AI Agents" and "Agentic Workflows" from fragmenting.
 */
export function mergeSemanticTopicLabels(args: {
  extractedTopics: readonly string[];
  existingTopics: readonly string[];
  vectors: ReadonlyMap<string, readonly number[]>;
  normalizeKey: (label: string) => string;
  threshold?: number;
  maxTopics?: number;
}): string[] {
  const threshold = args.threshold ?? TOPIC_MERGE_THRESHOLD;
  const maxTopics = args.maxTopics ?? 3;

  const existingEntries = args.existingTopics
    .map((label) => ({
      label,
      key: args.normalizeKey(label),
      vector: args.vectors.get(label),
    }))
    .filter((entry) => Boolean(entry.key));

  const seenKeys = new Set<string>();
  const accepted: Array<{ label: string; vector?: readonly number[] }> = [];

  for (const rawTopic of args.extractedTopics) {
    const rawKey = args.normalizeKey(rawTopic);
    if (!rawKey) {
      continue;
    }
    const rawVector = args.vectors.get(rawTopic);
    let canonical = rawTopic;
    let canonicalVector = rawVector;

    // 1. Exact key match against existing topics first.
    const exactExisting = existingEntries.find((e) => e.key === rawKey);
    if (exactExisting) {
      canonical = exactExisting.label;
      canonicalVector = exactExisting.vector ?? rawVector;
    } else if (rawVector && rawVector.length > 0) {
      // 2. Semantic match against existing topics.
      let bestExisting: (typeof existingEntries)[number] | null = null;
      let bestSim = -1;
      for (const existing of existingEntries) {
        if (!existing.vector || existing.vector.length !== rawVector.length) {
          continue;
        }
        const sim = cosineSimilarity(rawVector, existing.vector);
        if (sim >= threshold && sim > bestSim) {
          bestSim = sim;
          bestExisting = existing;
        }
      }
      if (bestExisting) {
        canonical = bestExisting.label;
        canonicalVector = bestExisting.vector;
      }
    }

    const canonicalKey = args.normalizeKey(canonical);
    if (!canonicalKey || seenKeys.has(canonicalKey)) {
      continue;
    }

    // 3. Semantic dedup against already-accepted topics in this article.
    if (canonicalVector && canonicalVector.length > 0) {
      const duplicateOfAccepted = accepted.some(
        (prev) =>
          prev.vector &&
          prev.vector.length === canonicalVector.length &&
          cosineSimilarity(canonicalVector, prev.vector) >= threshold,
      );
      if (duplicateOfAccepted) {
        continue;
      }
    }

    seenKeys.add(canonicalKey);
    accepted.push({ label: canonical, vector: canonicalVector });
    if (accepted.length >= maxTopics) {
      break;
    }
  }

  return accepted.map((entry) => entry.label);
}
