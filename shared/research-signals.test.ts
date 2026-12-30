import { expect, test } from "vitest";
import { rankSignals, type SignalRow } from "./research-signals";

function row(articleId: string, fields: Partial<SignalRow> = {}): SignalRow {
  return {
    articleId,
    saved: false,
    opens: 1,
    maxProgress: 0,
    updatedAt: 1,
    ...fields,
  };
}

test("one article read across windows counts once", () => {
  const ranked = rankSignals([
    row("a", { opens: 1, maxProgress: 50, updatedAt: 1 }),
    row("a", { opens: 1, maxProgress: 90, updatedAt: 2 }),
  ]);
  expect(ranked).toHaveLength(1);
  expect(ranked[0]).toMatchObject({
    articleId: "a",
    kind: "finish",
    opens: 2,
    maxProgress: 90,
    updatedAt: 2,
  });
});

test("a save outranks a heavily reopened finish, and reading a save adds to it", () => {
  const ranked = rankSignals([
    row("read", { maxProgress: 100, opens: 5 }),
    row("saved", { saved: true, opens: 0 }),
    row("both", { saved: true, opens: 0 }),
    row("both", { maxProgress: 100, opens: 1 }),
  ]);
  expect(ranked.map((signal) => [signal.articleId, signal.kind])).toEqual([
    ["both", "save"],
    ["saved", "save"],
    ["read", "finish"],
  ]);
});

test("a shallow open is dropped and a partial read ranks below a finish", () => {
  const ranked = rankSignals([
    row("idle", { opens: 4, maxProgress: 1 }),
    row("partial", { opens: 1, maxProgress: 45 }),
    row("finish", { opens: 1, maxProgress: 80 }),
  ]);
  expect(ranked.map((signal) => [signal.articleId, signal.kind])).toEqual([
    ["finish", "finish"],
    ["partial", "partial"],
  ]);
  expect(ranked[0].weight).toBeGreaterThan(ranked[1].weight);
});

test("reopens boost ranking up to a cap of five opens", () => {
  const [many, capped, once] = rankSignals([
    row("many", { opens: 20, maxProgress: 100, updatedAt: 3 }),
    row("capped", { opens: 5, maxProgress: 100, updatedAt: 2 }),
    row("once", { opens: 1, maxProgress: 100, updatedAt: 1 }),
  ]);
  expect(many.weight).toBe(capped.weight);
  expect(capped.weight).toBeGreaterThan(once.weight);
});

test("keeps the strongest signals up to the limit using opens and progress", () => {
  const rows = [
    row("a0", { opens: 1, maxProgress: 40 }),
    row("a1", { opens: 1, maxProgress: 80 }),
    row("a2", { opens: 1, maxProgress: 100 }),
    row("a3", { opens: 2, maxProgress: 90 }),
    row("a4", { opens: 3, maxProgress: 100 }),
  ];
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
      opens: 1,
      maxProgress: 85,
      updatedAt: day2,
      dayKeys: ["2026-11-12"],
    }),
  ]);

  expect(ranked.map((s) => s.articleId)).toEqual(["multi_day", "single_day"]);
  expect(ranked[0].distinctDays).toBe(2);
  expect(ranked[0].weight).toBeGreaterThan(ranked[1].weight);
});
