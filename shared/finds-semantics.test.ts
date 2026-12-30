import { describe, expect, test } from "vitest";
import {
  clusterStoryDuplicates,
  compressPositiveAnchors,
  formatFollowUpNote,
  mergeSemanticTopicLabels,
  pickRepresentativeChunks,
  scoreCandidateSemantics,
  selectDiverseSeedsByEmbedding,
  selectLlmCandidatesSemantic,
  selectWithMmr,
  type CandidateSemanticSignals,
  type TasteAnchor,
} from "./finds-semantics";
import { normalizeInterestKey } from "./interest-learning";

function unitVec(axes: Record<number, number>, dims = 16): number[] {
  const vec = new Array<number>(dims).fill(0);
  for (const [axis, value] of Object.entries(axes)) {
    vec[Number(axis)] = value;
  }
  const norm = Math.sqrt(vec.reduce((sum, x) => sum + x * x, 0)) || 1;
  return vec.map((x) => x / norm);
}

describe("compressPositiveAnchors", () => {
  test("clusters near-identical anchors while preserving distinct secondary interests", () => {
    const anchors: TasteAnchor[] = [
      {
        id: "h1",
        kind: "highlight",
        title: "SQLite WAL",
        weight: 1.25,
        embedding: unitVec({ 0: 1 }),
      },
      {
        id: "s1",
        kind: "saved",
        title: "SQLite Checkpoints",
        weight: 0.95,
        embedding: unitVec({ 0: 0.98, 1: 0.12 }),
      },
      {
        id: "s2",
        kind: "saved",
        title: "SQLite Replication",
        weight: 0.95,
        embedding: unitVec({ 0: 0.97, 1: -0.1 }),
      },
      {
        id: "s3",
        kind: "finished",
        title: "WebGPU Shaders",
        weight: 1.15,
        embedding: unitVec({ 4: 1 }),
      },
    ];

    const compressed = compressPositiveAnchors(anchors);
    expect(compressed).toHaveLength(2);
    expect(compressed.map((a) => a.title)).toEqual([
      "SQLite WAL",
      "WebGPU Shaders",
    ]);
    // Merged cluster gets a modest evidence weight boost.
    expect(compressed[0]!.weight).toBeGreaterThan(1.25);
  });
});

describe("clusterStoryDuplicates", () => {
  test("collapses cross-source duplicate stories, keeps primary source, and merges sourceUrls", () => {
    const candidates = [
      {
        url: "https://news.ycombinator.com/item?id=1",
        title: "Show HN: New SQLite WAL engine",
        host: "news.ycombinator.com",
        sourceUrl: "https://news.ycombinator.com/",
        fromFeed: true,
      },
      {
        url: "https://sqlite.dev/blog/new-wal-engine",
        title: "Introducing our new SQLite WAL storage engine",
        host: "sqlite.dev",
        excerpt:
          "A deep architectural writeup on durable write-ahead logging and zero-copy checkpoints.",
        publishedAt: 1_760_000_000_000,
        sourceUrl: "https://sqlite.dev/",
        fromFeed: true,
      },
      {
        url: "https://shaders.dev/webgpu-lighting",
        title: "WebGPU Radiance Cascades",
        host: "shaders.dev",
        sourceUrl: "https://shaders.dev/",
        fromFeed: true,
      },
    ];
    const embeddings = [
      unitVec({ 0: 0.99, 1: 0.14 }),
      unitVec({ 0: 1 }),
      unitVec({ 5: 1 }),
    ];

    const clustered = clusterStoryDuplicates(candidates, embeddings);
    expect(clustered.candidates).toHaveLength(2);
    expect(clustered.candidates[0]!.url).toBe(
      "https://sqlite.dev/blog/new-wal-engine",
    );
    expect(clustered.candidates[0]!.sourceUrls).toEqual(
      expect.arrayContaining([
        "https://news.ycombinator.com/",
        "https://sqlite.dev/",
      ]),
    );
    expect(clustered.candidates[0]!.storyClusterSize).toBe(2);
    expect(clustered.candidates[1]!.storyClusterSize).toBe(1);
  });
});

describe("scoreCandidateSemantics", () => {
  const highlightAnchor: TasteAnchor = {
    id: "hl:1",
    kind: "highlight",
    title: "Compilers for Agents",
    weight: 1.25,
    embedding: unitVec({ 0: 1 }),
    isRecentRead: true,
  };
  const recentArticle: TasteAnchor = {
    id: "art:1",
    kind: "finished",
    title: "SQLite Replication Notes",
    weight: 1.15,
    embedding: unitVec({ 2: 1 }),
    isRecentRead: true,
  };
  const negativeVector = unitVec({ 7: 1 });

  test("flags already-read rehash (>= 0.74), boosts grounded follow-up (0.46-0.73), penalizes negatives, and spots intermediate novelty (0.30-0.44)", () => {
    // 1. Rehash of recent article (~0.80 cosine)
    const rehash = scoreCandidateSemantics(unitVec({ 2: 0.8, 3: 0.6 }), {
      positiveAnchors: [highlightAnchor, recentArticle],
      recentDocs: [highlightAnchor, recentArticle],
      negativeVectors: [negativeVector],
    });
    expect(rehash.isRehash).toBe(true);
    expect(rehash.rehashPenalty).toBeGreaterThanOrEqual(0.35);
    expect(rehash.followUpMatch).toBeUndefined();

    // 2. Genuine follow-up to highlight (~0.56 cosine)
    const followUp = scoreCandidateSemantics(unitVec({ 0: 0.56, 1: 0.83 }), {
      positiveAnchors: [highlightAnchor, recentArticle],
      recentDocs: [highlightAnchor, recentArticle],
      negativeVectors: [negativeVector],
    });
    expect(followUp.isRehash).toBe(false);
    expect(followUp.followUpMatch).toMatchObject({
      title: "Compilers for Agents",
      kind: "highlight",
    });
    expect(formatFollowUpNote(followUp.followUpMatch!)).toBe(
      'Connects to your highlight in "Compilers for Agents"',
    );

    // 3. Dismissed / muted negative match (dismissed ~0.78, muted topic ~0.55)
    const dismissed = scoreCandidateSemantics(unitVec({ 7: 0.8, 8: 0.6 }), {
      positiveAnchors: [highlightAnchor, recentArticle],
      recentDocs: [highlightAnchor, recentArticle],
      negativeVectors: [negativeVector],
    });
    expect(dismissed.negativePenalty).toBeGreaterThan(0.3);

    const muted = scoreCandidateSemantics(unitVec({ 7: 0.58, 8: 0.81 }), {
      positiveAnchors: [highlightAnchor, recentArticle],
      recentDocs: [highlightAnchor, recentArticle],
      negativeVectors: [{ kind: "muted_topic", embedding: negativeVector }],
    });
    expect(muted.negativePenalty).toBeGreaterThan(0.2);

    // 4. Intermediate novelty band (0.30 - 0.44)
    const adjacent = scoreCandidateSemantics(unitVec({ 0: 0.37, 6: 0.93 }), {
      positiveAnchors: [highlightAnchor, recentArticle],
      recentDocs: [highlightAnchor, recentArticle],
      negativeVectors: [negativeVector],
    });
    expect(adjacent.isIntermediateNovelty).toBe(true);
  });
});

describe("selectLlmCandidatesSemantic", () => {
  test("pre-ranks full 120-item pool down to 50 while guaranteeing manual sources and wildcards", () => {
    const now = 1_760_000_000_000;
    const candidates = Array.from({ length: 120 }, (_, i) => ({
      url: `https://feed${i % 4}.dev/post-${i}`,
      sourceUrl: `https://feed${i % 4}.dev/`,
      publishedAt: now - i * 3600_000,
      discoveryKind: i === 115 ? ("adjacent" as const) : ("core" as const),
    }));

    const signalsByUrl = new Map<string, CandidateSemanticSignals>();
    for (let i = 0; i < candidates.length; i += 1) {
      const c = candidates[i]!;
      // Put a strong semantic gem deep in the pool (index 110) and a wildcard at 115.
      const tasteSimilarity =
        i === 110 ? 0.94 : i === 115 ? 0.55 : i < 30 ? 0.72 : 0.2;
      signalsByUrl.set(c.url, {
        tasteSimilarity,
        negativeSimilarity: i === 0 ? 0.9 : 0.1,
        negativePenalty: i === 0 ? 0.38 : 0,
        rehashSimilarity: 0.2,
        isRehash: false,
        rehashPenalty: 0,
        isIntermediateNovelty: i === 115 || i === 114,
        storyClusterSize: 1,
      });
    }

    const picked = selectLlmCandidatesSemantic({
      candidates,
      signalsByUrl,
      manualSourceUrls: new Set([
        "https://feed0.dev/",
        "https://feed1.dev/",
        "https://feed2.dev/",
        "https://feed3.dev/",
      ]),
      computeFreshness: () => 0.7,
      now,
      maxCandidates: 50,
      wildcardSlots: 8,
    });

    expect(picked).toHaveLength(50);
    // Deep semantic gem (index 110) beat the old 100-item cutoff!
    expect(picked.some((c) => c.url === "https://feed2.dev/post-110")).toBe(
      true,
    );
    // Adjacent intermediate-novelty wildcard (index 115) was reserved.
    expect(picked.some((c) => c.url === "https://feed3.dev/post-115")).toBe(
      true,
    );
  });
});

describe("selectWithMmr", () => {
  test("spaces out near-identical high-scoring candidates to improve feed diversity", () => {
    const items = [
      { id: "a1", score: 0.92, vec: unitVec({ 0: 1 }) },
      { id: "a2", score: 0.9, vec: unitVec({ 0: 0.99, 1: 0.12 }) },
      { id: "b1", score: 0.84, vec: unitVec({ 4: 1 }) },
    ];
    const picked: string[] = [];

    selectWithMmr({
      candidates: items,
      alreadyPickedVectors: [],
      getVector: (i) => i.vec,
      getScore: (i) => i.score,
      canTake: (i) => !picked.includes(i.id),
      take: (i) => picked.push(i.id),
      maxPick: 2,
      lambda: 0.75,
    });

    // Pick #1 is a1 (0.92); pick #2 prefers diverse b1 (0.84, sim 0) over near-duplicate a2 (0.90, sim 0.99).
    expect(picked).toEqual(["a1", "b1"]);
  });
});

describe("selectDiverseSeedsByEmbedding", () => {
  test("picks seeds from distinct library clusters instead of two articles on the same topic", () => {
    const seeds = [
      { url: "https://a.dev/sqlite-1", embedding: unitVec({ 0: 1 }) },
      { url: "https://a.dev/sqlite-2", embedding: unitVec({ 0: 0.98, 1: 0.15 }) },
      { url: "https://b.dev/webgpu-1", embedding: unitVec({ 4: 1 }) },
      { url: "https://c.dev/compilers-1", embedding: unitVec({ 8: 1 }) },
    ];

    const picked = selectDiverseSeedsByEmbedding(seeds, 3);
    expect(picked.map((s) => s.url)).toEqual([
      "https://a.dev/sqlite-1",
      "https://b.dev/webgpu-1",
      "https://c.dev/compilers-1",
    ]);
  });
});

describe("pickRepresentativeChunks", () => {
  test("selects the chunks closest to the document centroid and skips near-redundant overlaps", () => {
    const docVec = unitVec({ 0: 1 });
    const chunks = [
      { heading: "Intro", text: "Fluff opening paragraph.", embedding: unitVec({ 5: 1 }) },
      {
        heading: "WAL Design",
        text: "Core WAL design details and frame checksums.",
        embedding: unitVec({ 0: 0.98, 1: 0.1 }),
      },
      {
        heading: "WAL Design Copy",
        text: "Very similar overlap of WAL design.",
        embedding: unitVec({ 0: 0.97, 1: 0.12 }),
      },
      {
        heading: "Recovery",
        text: "Crash recovery replays committed checkpoints cleanly.",
        embedding: unitVec({ 0: 0.72, 2: 0.69 }),
      },
    ];

    const passages = pickRepresentativeChunks(chunks, docVec, { maxChunks: 2 });
    expect(passages).toEqual([
      "[WAL Design] Core WAL design details and frame checksums.",
      "[Recovery] Crash recovery replays committed checkpoints cleanly.",
    ]);
  });
});

describe("mergeSemanticTopicLabels", () => {
  test("maps near-synonym extracted topics onto existing canonical labels and deduplicates within batch", () => {
    const vectors = new Map<string, number[]>([
      ["AI Agents", unitVec({ 0: 1 })],
      ["Agentic Workflows", unitVec({ 0: 0.96, 1: 0.25 })],
      ["Autonomous Agents", unitVec({ 0: 0.95, 1: -0.22 })],
      ["Browser Engines", unitVec({ 4: 1 })],
      ["Browser Layout Engines", unitVec({ 4: 0.97, 5: 0.2 })],
    ]);

    const merged = mergeSemanticTopicLabels({
      extractedTopics: [
        "Agentic Workflows",
        "Autonomous Agents",
        "Browser Engines",
        "Browser Layout Engines",
      ],
      existingTopics: ["AI Agents"],
      vectors,
      normalizeKey: normalizeInterestKey,
    });

    expect(merged).toEqual(["AI Agents", "Browser Engines"]);
  });
});
