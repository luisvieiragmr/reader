/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const identity = {
  issuer: "https://clerk.example.com",
  subject: "user_a",
  tokenIdentifier: "https://clerk.example.com|user_a",
};

function asUser(t: ReturnType<typeof convexTest>, subject = "user_a") {
  return t.withIdentity({
    issuer: identity.issuer,
    subject,
    tokenIdentifier: `${identity.issuer}|${subject}`,
  });
}

describe("digest settings", () => {
  test("saves topics, links, and schedule for the signed-in user only", async () => {
    const t = convexTest(schema, modules);
    const user = asUser(t);
    const other = asUser(t, "user_b");

    expect(await user.query(api.settings.get, {})).toEqual({
      topics: [],
      cadence: "daily",
      enabled: false,
      nextRunAt: null,
      sources: [],
    });

    const saved = await user.mutation(api.settings.save, {
      topics: [" AI ", "TypeScript, Node.js"],
      cadence: "weekly",
      enabled: true,
      urls: ["lobste.rs", "https://www.rockpapershotgun.com/"],
    });

    expect(saved.topics).toEqual(["AI", "TypeScript", "Node.js"]);
    expect(saved.cadence).toBe("weekly");
    expect(saved.enabled).toBe(true);
    expect(typeof saved.nextRunAt).toBe("number");
    expect(saved.sources).toEqual([
      { url: "https://lobste.rs/", host: "lobste.rs" },
      {
        url: "https://rockpapershotgun.com/",
        host: "rockpapershotgun.com",
      },
    ]);

    expect(await other.query(api.settings.get, {})).toEqual({
      topics: [],
      cadence: "daily",
      enabled: false,
      nextRunAt: null,
      sources: [],
    });
  });

  test("keeps the due time when the schedule does not change, and drops removed links", async () => {
    const t = convexTest(schema, modules);
    const user = asUser(t);
    const first = await user.mutation(api.settings.save, {
      topics: ["AI"],
      cadence: "daily",
      enabled: true,
      urls: ["https://lobste.rs/", "https://news.ycombinator.com/"],
    });
    const second = await user.mutation(api.settings.save, {
      topics: ["AI", "React"],
      cadence: "daily",
      enabled: true,
      urls: ["news.ycombinator.com"],
    });
    expect(second.nextRunAt).toBe(first.nextRunAt);
    expect(second.sources).toEqual([
      { url: "https://news.ycombinator.com/", host: "news.ycombinator.com" },
    ]);

    const paused = await user.mutation(api.settings.save, {
      topics: ["AI", "React"],
      cadence: "daily",
      enabled: false,
      urls: ["news.ycombinator.com"],
    });
    expect(paused.nextRunAt).toBeNull();
    expect(await user.query(api.settings.get, {})).toEqual(paused);
  });

  test("rejects anonymous access, impersonation, and invalid links", async () => {
    const t = convexTest(schema, modules);
    await expect(t.query(api.settings.get, {})).rejects.toThrow(
      "Not authenticated",
    );
    const user = asUser(t);
    await expect(
      user.mutation(api.settings.save, {
        topics: [],
        cadence: "daily",
        enabled: false,
        urls: [],
        // @ts-expect-error Deliberately invalid caller-supplied ownership.
        userId: "user_b",
      }),
    ).rejects.toThrow();
    await expect(
      user.mutation(api.settings.save, {
        topics: ["AI"],
        cadence: "daily",
        enabled: false,
        urls: ["javascript:alert(1)"],
      }),
    ).rejects.toThrow("Enter a valid http(s) link.");
    await expect(
      user.mutation(api.settings.save, {
        topics: Array.from({ length: 31 }, (_, index) => `topic ${index}`),
        cadence: "daily",
        enabled: false,
        urls: [],
      }),
    ).rejects.toThrow("Add at most 30 topics.");
  });
});
