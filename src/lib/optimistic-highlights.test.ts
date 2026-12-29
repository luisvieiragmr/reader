import { expect, test } from "vitest";
import { mergeHighlights } from "./optimistic-highlights";

const saved = {
  _id: "saved",
  _creationTime: 1,
  updatedAt: 1,
  startOffset: 0,
  endOffset: 4,
  quote: "echo",
  color: "yellow" as const,
};

test("a failed pending color reveals the original without losing a concurrent save", () => {
  const draft = { ...saved, _id: "pending:1", color: "blue" as const };
  const other = { ...saved, _id: "other", startOffset: 5, endOffset: 9 };
  const confirmed = mergeHighlights([saved], [other]);
  expect(mergeHighlights(confirmed, [draft])).toEqual([other, draft]);
  expect(mergeHighlights(confirmed, [])).toEqual([saved, other]);
});

test("reconciling a duplicate span or replayed confirmation keeps one record", () => {
  const confirmed = { ...saved, _id: "confirmed" };
  expect(mergeHighlights([saved], [confirmed, confirmed])).toEqual([confirmed]);
});
