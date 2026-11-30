/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

test("the next run advances once for the due time that was read", async () => {
  const t = convexTest(schema, modules);
  const userId = "https://clerk.example.com|due";
  await t.run(async (ctx) => {
    await ctx.db.insert("preferences", {
      userId,
      topics: ["AI"],
      enabled: true,
      nextRunAt: 10,
    });
  });

  const first = await t.mutation(internal.settings.advanceNextRun, {
    userId,
    expectedNextRunAt: 10,
    nextRunAt: 20,
  });
  const second = await t.mutation(internal.settings.advanceNextRun, {
    userId,
    expectedNextRunAt: 10,
    nextRunAt: 30,
  });
  expect(first).toEqual({ updated: true });
  expect(second).toEqual({ updated: false });

  const row = await t.run(async (ctx) => {
    return await ctx.db
      .query("preferences")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
  });
  expect(row?.nextRunAt).toBe(20);
});
