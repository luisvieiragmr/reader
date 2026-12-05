/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const bridgeKey = "test-safari-bridge-secret";
const article = {
  url: "https://example.com/article",
  title: "Test article",
  bodyHtml: "Article text",
  wordCount: 2,
};

test("Safari approval issues a save-only credential for the approving account", async () => {
  vi.stubEnv("SAFARI_EXTENSION_SECRET", bridgeKey);
  try {
    const t = convexTest(schema, modules);
    const owner = t.withIdentity({ subject: "owner" });
    const other = t.withIdentity({ subject: "other" });
    const approve = {
      bridgeKey,
      requestId: "request",
      challenge: "challenge",
      approvalExpiresAt: Date.now() + 60_000,
    };
    const credentials = { bridgeKey, credentialHash: "hashed-token" };
    const claim = {
      ...credentials,
      requestId: approve.requestId,
      challenge: approve.challenge,
    };

    await expect(t.mutation(api.safari.approve, approve)).rejects.toThrow("Not authenticated");
    expect(await t.mutation(api.safari.claim, claim)).toBe("pending");
    expect(await owner.mutation(api.safari.approve, approve)).toBe(true);
    expect(await other.mutation(api.safari.approve, approve)).toBe(false);
    expect(await t.mutation(api.safari.claim, { ...claim, challenge: "wrong" })).toBe("expired");
    expect(await t.mutation(api.safari.claim, claim)).toBe("connected");
    expect(await t.mutation(api.safari.claim, claim)).toBe("connected");
    expect(await t.mutation(api.safari.claim, { ...claim, credentialHash: "other" })).toBe("expired");

    await expect(t.mutation(api.safari.finishSave, { ...credentials, bridgeKey: "wrong", article }))
      .rejects.toThrow("Unauthorized");
    expect(await t.mutation(api.safari.beginSave, credentials)).toBe("authorized");
    const id = await t.mutation(api.safari.finishSave, { ...credentials, article });
    expect(id).not.toBeNull();
    expect(await t.mutation(api.safari.finishSave, { ...credentials, article })).toBe(id);
    expect((await owner.query(api.articles.list, {})).map(({ _id }) => _id)).toEqual([id]);
    expect(await other.query(api.articles.list, {})).toEqual([]);

    const [{ id: connectionId }] = await owner.query(api.safari.list, { bridgeKey, now: Date.now() });
    await other.mutation(api.safari.disconnect, { bridgeKey, id: connectionId });
    expect(await t.mutation(api.safari.beginSave, credentials)).toBe("authorized");
    await owner.mutation(api.safari.disconnect, { bridgeKey, id: connectionId });
    expect(await t.mutation(api.safari.beginSave, credentials)).toBe("unauthorized");
    expect(await t.mutation(api.safari.finishSave, { ...credentials, article })).toBeNull();
  } finally {
    vi.unstubAllEnvs();
  }
});
