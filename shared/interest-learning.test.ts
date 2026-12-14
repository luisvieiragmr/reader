import { expect, test } from "vitest";
import {
  applyInterestEvidence,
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
