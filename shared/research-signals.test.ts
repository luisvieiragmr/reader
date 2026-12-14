import { expect, test } from "vitest";
import { rankSignals, type SignalRow } from "./research-signals";

function row(articleId: string, fields: Partial<SignalRow> = {}): SignalRow {
  return {
    articleId,
    saved: false,
    opens: 1,
    dwellMs: 0,
    maxProgress: 0,
    updatedAt: 1,
    ...fields,
  };
}

test("one article read across windows counts once", () => {
  const ranked = rankSignals([
    row("a", { dwellMs: 15_000, maxProgress: 50, updatedAt: 1 }),
    row("a", { dwellMs: 10_000, maxProgress: 90, updatedAt: 2 }),
  ]);
  expect(ranked).toHaveLength(1);
  expect(ranked[0]).toMatchObject({
    articleId: "a",
    kind: "finish",
    opens: 2,
    dwellMs: 25_000,
    maxProgress: 90,
    updatedAt: 2,
  });
});

test("a save outranks a long finish, and reading a save adds to it", () => {
  const ranked = rankSignals([
    row("read", { dwellMs: 20 * 60_000, maxProgress: 100, opens: 3 }),
    row("saved", { saved: true, opens: 0 }),
    row("both", { saved: true, opens: 0 }),
    row("both", { dwellMs: 60_000, maxProgress: 100 }),
  ]);
  expect(ranked.map((signal) => [signal.articleId, signal.kind])).toEqual([
    ["both", "save"],
    ["saved", "save"],
    ["read", "finish"],
  ]);
});

test("an idle tab is dropped and a fast scroll is only partial", () => {
  const ranked = rankSignals([
    row("idle", { dwellMs: 17 * 60_000, maxProgress: 1 }),
    row("skim", { dwellMs: 10_000, maxProgress: 100 }),
  ]);
  expect(ranked).toEqual([
    expect.objectContaining({ articleId: "skim", kind: "partial", weight: 0.5 }),
  ]);
});

test("dwell stops counting after twenty minutes", () => {
  const [long, capped] = rankSignals([
    row("long", { dwellMs: 2 * 60 * 60_000, maxProgress: 100, updatedAt: 2 }),
    row("capped", { dwellMs: 20 * 60_000, maxProgress: 100, updatedAt: 1 }),
  ]);
  expect(long.weight).toBe(capped.weight);
});

test("keeps the strongest signals up to the limit", () => {
  const rows = Array.from({ length: 5 }, (_, index) =>
    row(`a${index}`, { dwellMs: 30_000 * (index + 1), maxProgress: 100 }),
  );
  expect(rankSignals(rows, 2).map((signal) => signal.articleId)).toEqual([
    "a4",
    "a3",
  ]);
});

test("skips consumed signals and rewards multi-day recurrence over single-session bursts", () => {
  const day1 = Date.parse("2026-11-10T10:00:00Z");
  const day2 = Date.parse("2026-11-12T10:00:00Z");
  const day3 = Date.parse("2026-11-14T10:00:00Z");

  const ranked = rankSignals([
    row("consumed", { saved: true, updatedAt: day3, consumedAt: day3 }),
    row("single_day", {
      saved: true,
      updatedAt: day3,
      dayKeys: ["2026-11-14"],
    }),
    row("multi_day", {
      saved: true,
      updatedAt: day1,
      dayKeys: ["2026-11-10", "2026-11-12"],
    }),
    row("multi_day", {
      dwellMs: 25_000,
      maxProgress: 85,
      updatedAt: day2,
      dayKeys: ["2026-11-12"],
    }),
  ]);

  expect(ranked.map((s) => s.articleId)).toEqual(["multi_day", "single_day"]);
  expect(ranked[0].distinctDays).toBe(2);
  expect(ranked[0].weight).toBeGreaterThan(ranked[1].weight);
});
