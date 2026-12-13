import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  articles: defineTable({
    // Clerk tokenIdentifier. Optional only so pre-auth rows can exist as orphans.
    userId: v.optional(v.string()),
    url: v.string(),
    title: v.string(),
    author: v.optional(v.string()),
    source: v.optional(v.string()),
    publishedAt: v.optional(v.number()),
    excerpt: v.optional(v.string()),
    imageUrl: v.optional(v.string()),
    bodyHtml: v.string(),
    wordCount: v.number(),
    // Missing means a saved article from before finds were extracted.
    origin: v.optional(
      v.union(v.literal("saved"), v.literal("found"), v.literal("brief")),
    ),
  })
    .index("by_user", ["userId"])
    .index("by_user_and_url", ["userId", "url"])
    .index("by_user_and_origin", ["userId", "origin"]),

  safariConnections: defineTable({
    requestId: v.string(),
    challenge: v.string(),
    userId: v.string(),
    approvalExpiresAt: v.number(),
    credentialHash: v.optional(v.string()),
    credentialExpiresAt: v.optional(v.number()),
    windowStart: v.optional(v.number()),
    saveAttempts: v.optional(v.number()),
  })
    .index("by_request", ["requestId"])
    .index("by_credential", ["credentialHash"])
    .index("by_user", ["userId"]),

  preferences: defineTable({
    userId: v.string(),
    topics: v.array(v.string()),
    enabled: v.boolean(),
    briefsEnabled: v.optional(v.boolean()),
    nextRunAt: v.union(v.number(), v.null()),
    // Legacy prod field; new writes omit it.
    cadence: v.optional(v.string()),
  }).index("by_user", ["userId"]),

  sources: defineTable({
    userId: v.string(),
    url: v.string(),
    host: v.string(),
    position: v.number(),
    kind: v.optional(
      v.union(
        v.literal("feed"),
        v.literal("publication"),
        v.literal("aggregator"),
      ),
    ),
    feedUrl: v.optional(v.string()),
    lastFetchedAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    itemCount: v.optional(v.number()),
  })
    .index("by_user_and_position", ["userId", "position"])
    .index("by_user_and_url", ["userId", "url"]),

  // Article links extracted from the user's sources.
  finds: defineTable({
    userId: v.string(),
    url: v.string(),
    title: v.string(),
    excerpt: v.optional(v.string()),
    host: v.string(),
    publishedAt: v.optional(v.number()),
    imageUrl: v.optional(v.string()),
    articleId: v.optional(v.id("articles")),
    score: v.optional(v.number()),
    status: v.union(
      v.literal("new"),
      v.literal("saved"),
      v.literal("dismissed"),
    ),
  })
    .index("by_user", ["userId"])
    .index("by_user_and_url", ["userId", "url"])
    .index("by_user_and_status", ["userId", "status"]),

  // One agent thread per signed-in user.
  readerThreads: defineTable({
    userId: v.string(),
    threadId: v.string(),
  }).index("by_user", ["userId"]),

  // One row per user and article, updated in place from the reader.
  engagement: defineTable({
    userId: v.string(),
    articleId: v.id("articles"),
    firstOpenedAt: v.number(),
    lastOpenedAt: v.number(),
    openCount: v.number(),
    dwellMs: v.number(),
    maxProgress: v.number(),
    updatedAt: v.number(),
  }).index("by_user_and_article", ["userId", "articleId"]),

  // Saves and reading per research window. Claiming a brief starts a new window.
  signals: defineTable({
    userId: v.string(),
    windowStart: v.number(),
    articleId: v.id("articles"),
    saved: v.boolean(),
    opens: v.number(),
    dwellMs: v.number(),
    maxProgress: v.number(),
    updatedAt: v.number(),
  }).index("by_user_and_windowStart_and_article", [
    "userId",
    "windowStart",
    "articleId",
  ]),

  // One row per person. researchFrom only advances when a brief is written.
  activity: defineTable({
    userId: v.string(),
    windowStart: v.number(),
    researchFrom: v.number(),
    researchDueAt: v.number(),
    // Time of the claim whose run has not finished yet.
    claimedAt: v.union(v.number(), v.null()),
    idle: v.boolean(),
    attempts: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_idle_and_researchDueAt", ["idle", "researchDueAt"]),

  researchRuns: defineTable({
    userId: v.string(),
    from: v.number(),
    to: v.number(),
    status: v.union(
      v.literal("done"),
      v.literal("skipped"),
      v.literal("failed"),
    ),
    subject: v.optional(v.string()),
    supportIds: v.optional(v.array(v.id("articles"))),
    articleId: v.optional(v.id("articles")),
    error: v.optional(v.string()),
  })
    .index("by_user_and_to", ["userId", "to"])
    .index("by_user_and_status", ["userId", "status"])
    .index("by_user_and_articleId", ["userId", "articleId"]),
});
