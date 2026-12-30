import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  briefAccentValidator,
  briefExplainerStoredValidator,
  editorialGraphicValidator,
  findVote,
  magazineLetterValidator,
  magazinePrintRoleValidator,
  magazinePrintStatusValidator,
  relatedDocumentValidator,
  searchCollectionValidator,
  searchTargetKindValidator,
} from "./lib/validators";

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
    introArtStorageId: v.optional(v.id("_storage")),
    introArtAlt: v.optional(v.string()),
    briefAccent: v.optional(briefAccentValidator),
    briefVisuals: v.optional(v.array(briefExplainerStoredValidator)),
    // Legacy inline body; new writes store bodyHtml in `articleBodies`.
    bodyHtml: v.optional(v.string()),
    wordCount: v.number(),
    // Missing means a saved article from before finds were extracted.
    origin: v.optional(
      v.union(
        v.literal("saved"),
        v.literal("found"),
        v.literal("brief"),
        v.literal("bookmark"),
      ),
    ),
  })
    // eslint-disable-next-line @convex-dev/no-duplicate-indexes -- sorts user articles by _creationTime
    .index("by_user", ["userId"])
    .index("by_user_and_url", ["userId", "url"])
    .index("by_user_and_origin", ["userId", "origin"])
    .index("by_origin", ["origin"]),

  // Large article bodies split from `articles` so list/dedup/metadata queries don't pay DB I/O for HTML/Markdown.
  articleBodies: defineTable({
    articleId: v.id("articles"),
    bodyHtml: v.string(),
  }).index("by_articleId", ["articleId"]),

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
    autoLearnEnabled: v.optional(v.boolean()),
    nextRunAt: v.union(v.number(), v.null()),
    lastActiveAt: v.optional(v.number()),
    lastAdjacentAt: v.optional(v.number()),
    // Legacy prod field; new writes omit it.
    cadence: v.optional(v.string()),
  })
    .index("by_user", ["userId"])
    .index("by_enabled_and_nextRunAt", ["enabled", "nextRunAt"]),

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
    vote: v.optional(findVote),
    votedAt: v.optional(v.number()),
    userId: v.string(),
    url: v.string(),
    title: v.string(),
    excerpt: v.optional(v.string()),
    host: v.string(),
    publishedAt: v.optional(v.number()),
    imageUrl: v.optional(v.string()),
    articleId: v.optional(v.id("articles")),
    score: v.optional(v.number()),
    discoveryKind: v.optional(
      v.union(v.literal("core"), v.literal("adjacent")),
    ),
    discoveryNote: v.optional(v.string()),
    status: v.union(
      v.literal("new"),
      v.literal("saved"),
      v.literal("dismissed"),
    ),
  })
    // eslint-disable-next-line @convex-dev/no-duplicate-indexes -- sorts user finds by _creationTime
    .index("by_user", ["userId"])
    .index("by_user_and_url", ["userId", "url"])
    .index("by_user_and_status", ["userId", "status"])
    .index("by_user_and_votedAt", ["userId", "votedAt"])
    .index("by_user_and_articleId", ["userId", "articleId"]),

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
    // Denormalized from `articles` so hostAffinity avoids reading article documents.
    host: v.optional(v.string()),
    isBrief: v.optional(v.boolean()),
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
    firstSeenAt: v.optional(v.number()),
    dayKeys: v.optional(v.array(v.string())),
    consumedAt: v.optional(v.number()),
  }).index("by_user_and_windowStart_and_article", [
    "userId",
    "windowStart",
    "articleId",
  ]),

  // One row per person. researchFrom tracks the rolling floor for signal reads.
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
    domain: v.optional(v.string()),
    slot: v.optional(
      v.union(
        v.literal("deepening"),
        v.literal("topic_radar"),
        v.literal("cross_pollination"),
        v.literal("adjacent"),
      ),
    ),
    format: v.optional(
      v.union(
        v.literal("deep_dive"),
        v.literal("debate_map"),
        v.literal("state_of_play"),
        v.literal("field_note"),
      ),
    ),
    feedback: v.optional(v.union(v.literal("helpful"), v.literal("dismissed"))),
    feedbackAt: v.optional(v.number()),
    supportIds: v.optional(v.array(v.id("articles"))),
    articleId: v.optional(v.id("articles")),
    error: v.optional(v.string()),
  })
    .index("by_user_and_to", ["userId", "to"])
    .index("by_user_and_status", ["userId", "status"])
    .index("by_user_and_articleId", ["userId", "articleId"]),

  // Automatically learned topics and recurring publications with decay and mute state.
  learnedInterests: defineTable({
    userId: v.string(),
    kind: v.union(v.literal("topic"), v.literal("source")),
    key: v.string(),
    label: v.string(),
    sourceUrl: v.optional(v.string()),
    feedUrl: v.optional(v.string()),
    origin: v.optional(
      v.union(v.literal("reading"), v.literal("adjacent")),
    ),
    rationale: v.optional(v.string()),
    searchQuery: v.optional(v.string()),
    status: v.union(
      v.literal("candidate"),
      v.literal("suggested"),
      v.literal("active"),
      v.literal("muted"),
    ),
    score: v.number(),
    evidenceCount: v.number(),
    distinctDays: v.number(),
    lastDayKey: v.string(),
    lastSeenAt: v.number(),
    lastUpdatedAt: v.number(),
    sampleArticleIds: v.array(v.id("articles")),
  })
    .index("by_user_and_kind_and_key", ["userId", "kind", "key"])
    .index("by_user_and_status", ["userId", "status"])
    .index("by_user_and_kind_and_status", ["userId", "kind", "status"]),

  // Bounded queue of saved/finished articles awaiting interest extraction.
  learningCandidates: defineTable({
    userId: v.string(),
    articleId: v.id("articles"),
    reason: v.union(v.literal("saved"), v.literal("finished")),
    queuedAt: v.number(),
    processed: v.boolean(),
    processedAt: v.optional(v.number()),
  })
    .index("by_user_and_article", ["userId", "articleId"])
    .index("by_processed_and_queuedAt", ["processed", "queuedAt"])
    .index("by_user_and_processed_and_queuedAt", [
      "userId",
      "processed",
      "queuedAt",
    ]),

  // Per-user X OAuth 2.0 connection for bookmark syncing. Tokens are encrypted at rest.
  xConnections: defineTable({
    userId: v.string(),
    xUserId: v.string(),
    xUsername: v.string(),
    xName: v.optional(v.string()),
    encryptedAccessToken: v.string(),
    encryptedRefreshToken: v.optional(v.string()),
    tokenExpiresAt: v.number(),
    scope: v.string(),
    syncEnabled: v.boolean(),
    nextSyncAt: v.union(v.number(), v.null()),
    syncingSince: v.optional(v.number()),
    lastSyncedAt: v.optional(v.number()),
    lastSyncAdded: v.optional(v.number()),
    lastError: v.optional(v.string()),
  })
    .index("by_user", ["userId"])
    .index("by_syncEnabled_and_nextSyncAt", ["syncEnabled", "nextSyncAt"]),

  // Tracks imported X bookmark tweet IDs per user for deduplication and incremental stop.
  xSyncedBookmarks: defineTable({
    userId: v.string(),
    tweetId: v.string(),
    articleIds: v.array(v.id("articles")),
    syncedAt: v.number(),
  })
    .index("by_user_and_tweetId", ["userId", "tweetId"])
    .index("by_user_and_syncedAt", ["userId", "syncedAt"]),

  // Passage highlights and optional notes created while reading an article or magazine piece.
  highlights: defineTable({
    userId: v.string(),
    articleId: v.optional(v.id("articles")),
    magazinePieceId: v.optional(v.id("magazinePieces")),
    quote: v.string(),
    prefix: v.optional(v.string()),
    suffix: v.optional(v.string()),
    startOffset: v.number(),
    endOffset: v.number(),
    color: v.optional(
      v.union(
        v.literal("yellow"),
        v.literal("blue"),
        v.literal("green"),
        v.literal("pink"),
      ),
    ),
    updatedAt: v.number(),
  })
    // eslint-disable-next-line @convex-dev/no-duplicate-indexes -- sorts all user highlights by _creationTime
    .index("by_user", ["userId"])
    .index("by_user_and_article", ["userId", "articleId"])
    .index("by_user_and_magazinePiece", ["userId", "magazinePieceId"]),

  // Weekly Friday magazine editions curated and illustrated per user.
  magazineIssues: defineTable({
    userId: v.string(),
    issueNumber: v.number(),
    weekKey: v.string(),
    title: v.string(),
    dateLabel: v.string(),
    publishedAt: v.number(),
    weekStart: v.number(),
    weekEnd: v.number(),
    status: v.union(
      v.literal("planning"),
      v.literal("writing"),
      v.literal("illustrating"),
      v.literal("ready"),
      v.literal("failed"),
    ),
    artStyleSlug: v.string(),
    artStyleName: v.string(),
    artStylePrompt: v.string(),
    coverInk: v.union(v.literal("light"), v.literal("dark")),
    accentColor: v.string(),
    coverPrompt: v.optional(v.string()),
    coverStorageId: v.optional(v.id("_storage")),
    coverAlt: v.optional(v.string()),
    printLetter: v.optional(magazineLetterValidator),
    openQuestions: v.optional(v.array(v.string())),
    printStatus: v.optional(magazinePrintStatusValidator),
    printPreparedAt: v.optional(v.number()),
    printError: v.optional(v.string()),
    error: v.optional(v.string()),
    artError: v.optional(v.string()),
  })
    .index("by_user_and_issueNumber", ["userId", "issueNumber"])
    .index("by_user_and_weekKey", ["userId", "weekKey"]),

  // Ordered editorial pieces inside a magazine issue.
  magazinePieces: defineTable({
    issueId: v.id("magazineIssues"),
    userId: v.string(),
    position: v.number(),
    slug: v.string(),
    kind: v.union(
      v.literal("commissioned"),
      v.literal("saved"),
      v.literal("bookmark"),
      v.literal("brief"),
      v.literal("find"),
      v.literal("marginalia"),
    ),
    articleId: v.optional(v.id("articles")),
    title: v.string(),
    byline: v.optional(v.string()),
    sourceLabel: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    bodyHtml: v.string(),
    wordCount: v.number(),
    artStorageId: v.optional(v.id("_storage")),
    artPrompt: v.optional(v.string()),
    artAlt: v.optional(v.string()),
    printRole: v.optional(magazinePrintRoleValidator),
    printDeck: v.optional(v.string()),
    pullQuote: v.optional(v.string()),
    graphic: v.optional(editorialGraphicValidator),
    highlights: v.optional(
      v.array(
        v.object({
          quote: v.string(),
          note: v.optional(v.string()),
          articleTitle: v.string(),
          source: v.optional(v.string()),
        }),
      ),
    ),
  })
    .index("by_issue_and_position", ["issueId", "position"])
    .index("by_user", ["userId"]),

  // Deployment-wide runtime controls (used for dev-only cron toggles).
  deploymentSettings: defineTable({
    key: v.string(),
    enabled: v.boolean(),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  // Chunk-level lexical (BM25) + vector index across articles, briefs, commissioned essays, and highlights.
  searchChunks: defineTable({
    userId: v.string(),
    collection: searchCollectionValidator,
    // Composite key `${userId}:${collection}` for Convex vectorSearch single-field filtering.
    scopeKey: v.string(),
    // Stable key `${targetKind}:${docId}` for idempotent replace/delete.
    sourceKey: v.string(),
    articleId: v.optional(v.id("articles")),
    magazinePieceId: v.optional(v.id("magazinePieces")),
    magazineIssueNumber: v.optional(v.number()),
    magazinePieceSlug: v.optional(v.string()),
    highlightId: v.optional(v.id("highlights")),
    seq: v.number(),
    startOffset: v.number(),
    endOffset: v.number(),
    title: v.string(),
    heading: v.optional(v.string()),
    author: v.optional(v.string()),
    sourceLabel: v.optional(v.string()),
    url: v.optional(v.string()),
    text: v.string(),
    searchText: v.string(),
    anchorText: v.string(),
    publishedAt: v.optional(v.number()),
    contentHash: v.string(),
    embeddingVersion: v.string(),
    embedding: v.array(v.float64()),
    indexedAt: v.number(),
  })
    .index("by_user_and_sourceKey", ["userId", "sourceKey"])
    .index("by_user_and_collection", ["userId", "collection"])
    .searchIndex("search_text", {
      searchField: "searchText",
      filterFields: ["userId", "collection"],
    })
    .vectorIndex("by_embedding", {
      vectorField: "embedding",
      dimensions: 1024,
      filterFields: ["userId", "scopeKey"],
    }),

  // Document-level mean-pooled embeddings + precomputed reactive related links.
  documentEmbeddings: defineTable({
    userId: v.string(),
    collection: searchCollectionValidator,
    scopeKey: v.string(),
    sourceKey: v.string(),
    articleId: v.optional(v.id("articles")),
    magazinePieceId: v.optional(v.id("magazinePieces")),
    magazineIssueNumber: v.optional(v.number()),
    magazinePieceSlug: v.optional(v.string()),
    title: v.string(),
    sourceLabel: v.optional(v.string()),
    url: v.optional(v.string()),
    publishedAt: v.optional(v.number()),
    chunkCount: v.number(),
    contentHash: v.string(),
    embeddingVersion: v.string(),
    embedding: v.array(v.float64()),
    related: v.optional(v.array(relatedDocumentValidator)),
    indexedAt: v.number(),
  })
    .index("by_user_and_sourceKey", ["userId", "sourceKey"])
    .index("by_user_and_articleId", ["userId", "articleId"])
    .index("by_user_and_collection", ["userId", "collection"])
    .vectorIndex("by_embedding", {
      vectorField: "embedding",
      dimensions: 1024,
      filterFields: ["userId", "scopeKey"],
    }),

  // Durable async queue of documents waiting to be chunked and embedded.
  indexingJobs: defineTable({
    userId: v.string(),
    sourceKey: v.string(),
    targetKind: searchTargetKindValidator,
    articleId: v.optional(v.id("articles")),
    magazinePieceId: v.optional(v.id("magazinePieces")),
    highlightId: v.optional(v.id("highlights")),
    status: v.union(
      v.literal("pending"),
      v.literal("processing"),
      v.literal("failed"),
    ),
    attempts: v.number(),
    lastError: v.optional(v.string()),
    queuedAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user_and_sourceKey", ["userId", "sourceKey"])
    .index("by_user_and_status", ["userId", "status"])
    .index("by_status_and_queuedAt", ["status", "queuedAt"]),
});
