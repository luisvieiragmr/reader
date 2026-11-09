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
    origin: v.optional(v.union(v.literal("saved"), v.literal("found"))),
  })
    .index("by_user", ["userId"])
    .index("by_user_and_url", ["userId", "url"]),

  preferences: defineTable({
    userId: v.string(),
    topics: v.array(v.string()),
    cadence: v.union(
      v.literal("daily"),
      v.literal("every_3_days"),
      v.literal("weekly"),
    ),
    enabled: v.boolean(),
    nextRunAt: v.union(v.number(), v.null()),
  })
    .index("by_user", ["userId"])
    .index("by_enabled_and_nextRunAt", ["enabled", "nextRunAt"]),

  sources: defineTable({
    userId: v.string(),
    url: v.string(),
    host: v.string(),
    position: v.number(),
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
    status: v.union(
      v.literal("new"),
      v.literal("saved"),
      v.literal("dismissed"),
    ),
  })
    .index("by_user", ["userId"])
    .index("by_user_and_url", ["userId", "url"])
    .index("by_user_and_status", ["userId", "status"]),
});
