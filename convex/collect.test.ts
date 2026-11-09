/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

test("due users are enabled preferences whose next run has passed", async () => {
  const t = convexTest(schema, modules);
  const now = 1_000_000;
  await t.run(async (ctx) => {
    await ctx.db.insert("preferences", {
      userId: "https://clerk.example.com|due",
      topics: ["AI"],
      cadence: "daily",
      enabled: true,
      nextRunAt: now - 1,
    });
    await ctx.db.insert("sources", {
      userId: "https://clerk.example.com|due",
      url: "https://lobste.rs/",
      host: "lobste.rs",
      position: 0,
    });
    await ctx.db.insert("preferences", {
      userId: "https://clerk.example.com|later",
      topics: ["AI"],
      cadence: "daily",
      enabled: true,
      nextRunAt: now + 10,
    });
    await ctx.db.insert("preferences", {
      userId: "https://clerk.example.com|off",
      topics: ["AI"],
      cadence: "daily",
      enabled: false,
      nextRunAt: now - 1,
    });
    await ctx.db.insert("preferences", {
      userId: "https://clerk.example.com|unset",
      topics: ["AI"],
      cadence: "daily",
      enabled: true,
      nextRunAt: null,
    });
  });

  const due = await t.query(internal.settings.due, { now });
  expect(due).toEqual([
    {
      userId: "https://clerk.example.com|due",
      topics: ["AI"],
      cadence: "daily",
      nextRunAt: now - 1,
      sources: [{ url: "https://lobste.rs/", host: "lobste.rs" }],
    },
  ]);
});

test("the next run advances once for the due time that was read", async () => {
  const t = convexTest(schema, modules);
  const userId = "https://clerk.example.com|due";
  await t.run(async (ctx) => {
    await ctx.db.insert("preferences", {
      userId,
      topics: ["AI"],
      cadence: "weekly",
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
