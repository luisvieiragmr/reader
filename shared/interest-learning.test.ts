import { expect, test } from "vitest";
import {
  applyInterestEvidence,
  buildInterestExtractionPrompt,
  canonicalizeExtractedTopicsSemantic,
  decayScore,
  evaluateInterestDecay,
  FINISHED_EVIDENCE_WEIGHT,
  isEligibleLearnedSourceHost,
  learnedSourceFromArticleUrl,
  sanitizeExtractedTopics,
  SAVED_EVIDENCE_WEIGHT,
} from "./interest-learning";

const DAY_MS = 24 * 60 * 60 * 1000;
const T0 = Date.parse("2026-11-01T10:00:00Z");

test("decayScore halves over the configured half-life", () => {
  expect(decayScore(4, 28 * DAY_MS)).toBeCloseTo(2, 3);
  expect(decayScore(4, 56 * DAY_MS)).toBeCloseTo(1, 3);
  expect(decayScore(4, 0)).toBe(4);
});

test("single-day burst stays candidate; multi-day recurrence promotes to active; inactivity retires it", () => {
  // 3 articles in one afternoon -> distinctDays = 1 -> stays candidate (anti-toilet-seat).
  let state = applyInterestEvidence({
    existing: null,
    weight: SAVED_EVIDENCE_WEIGHT,
    articleId: "a1",
    now: T0,
  });
  state = applyInterestEvidence({
    existing: state,
    weight: SAVED_EVIDENCE_WEIGHT,
    articleId: "a2",
    now: T0 + 10_000,
  });
  state = applyInterestEvidence({
    existing: state,
    weight: FINISHED_EVIDENCE_WEIGHT,
    articleId: "a3",
    now: T0 + 20_000,
  });
  expect(state.distinctDays).toBe(1);
  expect(state.evidenceCount).toBe(3);
  expect(state.status).toBe("candidate");

  // One more read on a different day -> distinctDays = 2 -> promotes to active!
  state = applyInterestEvidence({
    existing: state,
    weight: FINISHED_EVIDENCE_WEIGHT,
    articleId: "a4",
    now: T0 + 2 * DAY_MS,
  });
  expect(state.distinctDays).toBe(2);
  expect(state.status).toBe("active");

  // After 90 days of inactivity, score decays below threshold and retires back to candidate.
  const retired = evaluateInterestDecay(state, T0 + 95 * DAY_MS);
  expect(retired.score).toBeLessThan(0.75);
  expect(retired.status).toBe("candidate");
});

test("muted interest never reactivates on new evidence", () => {
  const muted = {
    status: "muted" as const,
    score: 1,
    evidenceCount: 1,
    distinctDays: 1,
    lastDayKey: "2026-11-01",
    lastSeenAt: T0,
    lastUpdatedAt: T0,
    sampleArticleIds: ["a1"],
  };
  const next = applyInterestEvidence({
    existing: muted,
    weight: FINISHED_EVIDENCE_WEIGHT,
    articleId: "a2",
    now: T0 + 3 * DAY_MS,
  });
  expect(next.status).toBe("muted");
});

test("isEligibleLearnedSourceHost allows independent publications and blocks aggregators and generic platforms", () => {
  expect(isEligibleLearnedSourceHost("simonwillison.net")).toBe(true);
  expect(isEligibleLearnedSourceHost("stratechery.com")).toBe(true);
  expect(isEligibleLearnedSourceHost("astralcodexten.substack.com")).toBe(true);

  expect(isEligibleLearnedSourceHost("news.ycombinator.com")).toBe(false);
  expect(isEligibleLearnedSourceHost("lobste.rs")).toBe(false);
  expect(isEligibleLearnedSourceHost("reddit.com")).toBe(false);
  expect(isEligibleLearnedSourceHost("medium.com")).toBe(false);
  expect(isEligibleLearnedSourceHost("substack.com")).toBe(false);
  expect(isEligibleLearnedSourceHost("github.com")).toBe(false);
  expect(isEligibleLearnedSourceHost("x.com")).toBe(false);
  expect(isEligibleLearnedSourceHost("amazon.com")).toBe(false);

  expect(learnedSourceFromArticleUrl("https://www.simonwillison.net/2026/post/")).toEqual({
    key: "simonwillison.net",
    label: "simonwillison.net",
    sourceUrl: "https://simonwillison.net/",
  });
  expect(learnedSourceFromArticleUrl("https://github.com/org/repo")).toBeNull();
});

test("sanitizeExtractedTopics deduplicates, enforces length bounds, and caps at 3", () => {
  expect(
    sanitizeExtractedTopics([
      "  AI Agents ",
      "ai agents",
      "A",
      "Distributed systems",
      "Compiler design",
      "Fourth topic dropped",
      "x".repeat(60),
    ]),
  ).toEqual(["AI Agents", "Distributed systems", "Compiler design"]);
});

test("buildInterestExtractionPrompt prefers representative passages over short excerpt fallback", () => {
  const prompt = buildInterestExtractionPrompt({
    articles: [
      {
        articleId: "a1",
        title: "A Clever Metaphorical Title",
        url: "https://blog.example.com/metaphor",
        excerpt: "Short opening hook.",
        passages: [
          "[Architecture] Write-ahead logging ensures crash-safe SQLite replication.",
          "[Benchmarks] Throughput scales linearly across NVMe reads.",
        ],
        reason: "finished",
      },
      {
        articleId: "a2",
        title: "Unindexed Essay",
        url: "https://blog.example.com/unindexed",
        excerpt: "Fallback excerpt text.",
        reason: "saved",
      },
    ],
    existingTopics: ["SQLite internals"],
  });

  expect(prompt).toContain("Passage: [Architecture] Write-ahead logging");
  expect(prompt).not.toContain("Short opening hook.");
  expect(prompt).toContain("Fallback excerpt text.");
});

test("canonicalizeExtractedTopicsSemantic merges synonyms onto existing topics and across the same batch", async () => {
  function vec(axes: Record<number, number>): number[] {
    const v = new Array<number>(12).fill(0);
    for (const [k, val] of Object.entries(axes)) {
      v[Number(k)] = val;
    }
    const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
    return v.map((x) => x / norm);
  }

  const merged = await canonicalizeExtractedTopicsSemantic({
    existingTopics: ["AI Agents"],
    extracted: [
      {
        articleId: "a1",
        intentType: "enduring_curiosity",
        topics: ["Agentic Workflows", "Browser Layout Engines"],
      },
      {
        articleId: "a2",
        intentType: "enduring_curiosity",
        topics: ["Browser Rendering Engines"],
      },
    ],
    embedTexts: async (labels) =>
      labels.map((label) => {
        if (/agent/i.test(label)) return vec({ 0: 0.99, 1: label === "AI Agents" ? 0 : 0.12 });
        if (/browser/i.test(label)) return vec({ 4: 0.99, 5: label.includes("Layout") ? 0 : 0.1 });
        return vec({ 9: 1 });
      }),
  });

  expect(merged).toEqual([
    {
      articleId: "a1",
      intentType: "enduring_curiosity",
      topics: ["AI Agents", "Browser Layout Engines"],
    },
    {
      articleId: "a2",
      intentType: "enduring_curiosity",
      topics: ["Browser Layout Engines"],
    },
  ]);
});
