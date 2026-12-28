import { expect, test } from "vitest";
import {
  COLLECT_INACTIVE_INTERVAL_MS,
  COLLECT_INACTIVITY_THRESHOLD_MS,
  COLLECT_INTERVAL_MS,
  collectIntervalForActivity,
  nextRunAtForSave,
  normalizeSources,
  normalizeTopics,
} from "./settings";

test("topics trim, split on commas, and ignore duplicates", () => {
  const result = normalizeTopics(["  AI, TypeScript ", "typescript", "Node.js"]);
  expect(result).toEqual({
    ok: true,
    topics: ["AI", "TypeScript", "Node.js"],
  });
});

test("topics reject an over-long label and a list past the cap", () => {
  expect(normalizeTopics(["x".repeat(49)]).ok).toBe(false);
  expect(normalizeTopics(Array.from({ length: 31 }, (_, i) => `topic ${i}`)).ok).toBe(
    false,
  );
});

test("links become https hosts without www, and duplicates collapse", () => {
  const result = normalizeSources([
    "lobste.rs",
    "https://www.rockpapershotgun.com/",
    "https://rockpapershotgun.com/",
  ]);
  expect(result).toEqual({
    ok: true,
    sources: [
      { url: "https://lobste.rs/", host: "lobste.rs" },
      {
        url: "https://rockpapershotgun.com/",
        host: "rockpapershotgun.com",
      },
    ],
  });
});

test("links reject non-http URLs and bare names", () => {
  expect(normalizeSources(["javascript:alert(1)"]).ok).toBe(false);
  expect(normalizeSources(["not a link"]).ok).toBe(false);
});

test("the due time stays put unless finds are turned off or back on", () => {
  const previous = {
    enabled: true,
    nextRunAt: 10,
  };
  expect(nextRunAtForSave(previous, { enabled: true }, 50)).toBe(10);
  expect(nextRunAtForSave(previous, { enabled: false }, 50)).toBeNull();
  expect(
    nextRunAtForSave({ enabled: false, nextRunAt: null }, { enabled: true }, 50),
  ).toBe(50);
  expect(nextRunAtForSave(null, { enabled: true }, 50)).toBe(50);
  expect(
    nextRunAtForSave({ enabled: true, nextRunAt: null }, { enabled: true }, 50),
  ).toBe(50);
});

test("nextRunAtForSave resets to now when topics, sources, or changed flag differ", () => {
  const previous = {
    enabled: true,
    nextRunAt: 1000,
    topics: ["AI", "TypeScript"],
    sources: ["https://simonwillison.net/", "https://lobste.rs/"],
  };

  // Unchanged (case/order/www-insensitive) keeps cooldown
  expect(
    nextRunAtForSave(
      previous,
      {
        enabled: true,
        topics: ["typescript", "AI"],
        sources: ["lobste.rs", "https://www.simonwillison.net/"],
      },
      500,
    ),
  ).toBe(1000);

  // Explicit changed flag resets cooldown
  expect(nextRunAtForSave(previous, { enabled: true, changed: true }, 500)).toBe(
    500,
  );

  // Topics changed resets cooldown
  expect(
    nextRunAtForSave(
      previous,
      { enabled: true, topics: ["AI", "TypeScript", "Rust"] },
      500,
    ),
  ).toBe(500);

  // Sources changed (via sources or urls) resets cooldown
  expect(
    nextRunAtForSave(
      previous,
      { enabled: true, urls: ["https://simonwillison.net/", "https://overreacted.io/"] },
      500,
    ),
  ).toBe(500);

  // Disabled always returns null even when changed
  expect(
    nextRunAtForSave(previous, { enabled: false, changed: true }, 500),
  ).toBeNull();
});

test("collectIntervalForActivity uses 4h when active within 2 days and 24h after 2 days or when unknown", () => {
  const now = Date.parse("2026-12-24T12:00:00Z");

  expect(COLLECT_INACTIVITY_THRESHOLD_MS).toBe(2 * 24 * 60 * 60 * 1000);
  expect(collectIntervalForActivity(now - 60_000, now)).toBe(COLLECT_INTERVAL_MS);
  expect(
    collectIntervalForActivity(now - COLLECT_INACTIVITY_THRESHOLD_MS + 1, now),
  ).toBe(COLLECT_INTERVAL_MS);
  expect(
    collectIntervalForActivity(now - COLLECT_INACTIVITY_THRESHOLD_MS, now),
  ).toBe(COLLECT_INACTIVE_INTERVAL_MS);
  expect(
    collectIntervalForActivity(now - COLLECT_INACTIVITY_THRESHOLD_MS - 3600_000, now),
  ).toBe(COLLECT_INACTIVE_INTERVAL_MS);
  expect(collectIntervalForActivity(null, now)).toBe(COLLECT_INACTIVE_INTERVAL_MS);
  expect(collectIntervalForActivity(undefined, now)).toBe(COLLECT_INACTIVE_INTERVAL_MS);
});
