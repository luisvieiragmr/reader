import { ConvexError, v } from "convex/values";
import { env, mutation, query, type MutationCtx } from "./_generated/server";
import { saveArticleForUser, saveFields } from "./articles";
import { requireUserId } from "./lib/auth";

const bridgeFields = { bridgeKey: v.string() };
const day = 24 * 60 * 60 * 1000;

function requireBridge(key: string) {
  const secret = env.SAFARI_EXTENSION_SECRET;
  if (!secret || key.length !== secret.length) throw new ConvexError("Unauthorized");
  let difference = 0;
  for (let i = 0; i < secret.length; i++) {
    difference |= secret.charCodeAt(i) ^ key.charCodeAt(i);
  }
  if (difference) throw new ConvexError("Unauthorized");
}

export const approve = mutation({
  args: {
    ...bridgeFields,
    requestId: v.string(),
    challenge: v.string(),
    approvalExpiresAt: v.number(),
  },
  returns: v.boolean(),
  handler: async (ctx, { bridgeKey, ...request }) => {
    requireBridge(bridgeKey);
    const userId = await requireUserId(ctx);
    if (request.approvalExpiresAt <= Date.now()) return false;
    const existing = await ctx.db.query("safariConnections").withIndex("by_request", (q) =>
      q.eq("requestId", request.requestId),
    ).unique();
    if (existing) return existing.userId === userId && !existing.credentialHash;
    await ctx.db.insert("safariConnections", { ...request, userId });
    return true;
  },
});

export const claim = mutation({
  args: {
    ...bridgeFields,
    requestId: v.string(),
    challenge: v.string(),
    credentialHash: v.string(),
  },
  returns: v.union(v.literal("pending"), v.literal("connected"), v.literal("expired")),
  handler: async (ctx, { bridgeKey, requestId, challenge, credentialHash }) => {
    requireBridge(bridgeKey);
    const row = await ctx.db.query("safariConnections").withIndex("by_request", (q) =>
      q.eq("requestId", requestId),
    ).unique();
    if (!row) return "pending";
    if (row.approvalExpiresAt <= Date.now() || row.challenge !== challenge) return "expired";
    // Replaying the same proof during the approval window returns the same credential.
    if (row.credentialHash) return row.credentialHash === credentialHash ? "connected" : "expired";
    await ctx.db.patch("safariConnections", row._id, {
      credentialHash,
      credentialExpiresAt: Date.now() + 180 * day,
    });
    return "connected";
  },
});

async function activeConnection(ctx: MutationCtx, credentialHash: string) {
  const row = await ctx.db.query("safariConnections").withIndex("by_credential", (q) =>
    q.eq("credentialHash", credentialHash),
  ).unique();
  return row && (row.credentialExpiresAt ?? 0) > Date.now() ? row : null;
}

export const beginSave = mutation({
  args: { ...bridgeFields, credentialHash: v.string() },
  returns: v.union(v.literal("authorized"), v.literal("unauthorized"), v.literal("limited")),
  handler: async (ctx, { bridgeKey, credentialHash }) => {
    requireBridge(bridgeKey);
    const row = await activeConnection(ctx, credentialHash);
    if (!row) return "unauthorized";
    const now = Date.now();
    const windowStart = row.windowStart ?? 0;
    const sameWindow = now - windowStart < 60_000;
    const attempts = sameWindow ? (row.saveAttempts ?? 0) : 0;
    if (attempts >= 10) return "limited";
    await ctx.db.patch("safariConnections", row._id, {
      windowStart: sameWindow ? windowStart : now,
      saveAttempts: attempts + 1,
    });
    return "authorized";
  },
});

export const finishSave = mutation({
  args: { ...bridgeFields, credentialHash: v.string(), article: v.object(saveFields) },
  returns: v.union(v.id("articles"), v.null()),
  handler: async (ctx, { bridgeKey, credentialHash, article }) => {
    requireBridge(bridgeKey);
    const row = await activeConnection(ctx, credentialHash);
    return row ? await saveArticleForUser(ctx, row.userId, article) : null;
  },
});

export const list = query({
  args: { ...bridgeFields, now: v.number() },
  returns: v.array(v.object({
    id: v.id("safariConnections"),
    connectedAt: v.number(),
  })),
  handler: async (ctx, { bridgeKey, now }) => {
    requireBridge(bridgeKey);
    const userId = await requireUserId(ctx);
    const rows = await ctx.db.query("safariConnections").withIndex("by_user", (q) =>
      q.eq("userId", userId),
    ).order("desc").take(50);
    return rows.filter((row) => (row.credentialExpiresAt ?? 0) > now).map((row) => ({
      id: row._id,
      connectedAt: row._creationTime,
    }));
  },
});

export const disconnect = mutation({
  args: { ...bridgeFields, id: v.string() },
  returns: v.null(),
  handler: async (ctx, { id, bridgeKey }) => {
    requireBridge(bridgeKey);
    const userId = await requireUserId(ctx);
    const normalized = ctx.db.normalizeId("safariConnections", id);
    const row = normalized ? await ctx.db.get("safariConnections", normalized) : null;
    if (row?.userId === userId) {
      await ctx.db.patch("safariConnections", row._id, { credentialExpiresAt: 0, approvalExpiresAt: 0 });
    }
    return null;
  },
});
