import { expect, test } from "vitest";
import {
  cadenceIntervalMs,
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

test("cadence intervals are a day, three days, and a week", () => {
  const day = 24 * 60 * 60 * 1000;
  expect(cadenceIntervalMs("daily")).toBe(day);
  expect(cadenceIntervalMs("every_3_days")).toBe(3 * day);
  expect(cadenceIntervalMs("weekly")).toBe(7 * day);
});

test("the due time stays put unless the schedule changes", () => {
  const previous = {
    enabled: true,
    cadence: "daily" as const,
    nextRunAt: 10,
  };
  expect(
    nextRunAtForSave(previous, { enabled: true, cadence: "daily" }, 50),
  ).toBe(10);
  expect(
    nextRunAtForSave(previous, { enabled: true, cadence: "weekly" }, 50),
  ).toBe(50);
  expect(
    nextRunAtForSave(previous, { enabled: false, cadence: "daily" }, 50),
  ).toBeNull();
  expect(
    nextRunAtForSave(null, { enabled: true, cadence: "daily" }, 50),
  ).toBe(50);
});
