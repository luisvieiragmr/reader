import { v } from "convex/values";

export const findVote = v.union(v.literal("up"), v.literal("down"));

export const briefAccentValidator = v.union(
  v.literal("slate"),
  v.literal("terracotta"),
  v.literal("moss"),
  v.literal("ochre"),
);

export const magazineLetterValidator = v.object({
  title: v.string(),
  body: v.string(),
});

export const magazinePrintRoleValidator = v.union(
  v.literal("feature"),
  v.literal("dispatch"),
  v.literal("marginalia"),
  v.literal("digital_only"),
);

export const magazinePrintStatusValidator = v.union(
  v.literal("idle"),
  v.literal("preparing"),
  v.literal("ready"),
  v.literal("failed"),
);

export const editorialGraphicValidator = v.union(
  v.object({
    kind: v.literal("comparison"),
    title: v.string(),
    caption: v.optional(v.string()),
    leftLabel: v.string(),
    rightLabel: v.string(),
    rows: v.array(
      v.object({
        dimension: v.string(),
        left: v.string(),
        right: v.string(),
      }),
    ),
  }),
  v.object({
    kind: v.literal("timeline"),
    title: v.string(),
    caption: v.optional(v.string()),
    events: v.array(
      v.object({
        marker: v.string(),
        label: v.string(),
        detail: v.string(),
      }),
    ),
  }),
  v.object({
    kind: v.literal("metrics"),
    title: v.string(),
    caption: v.optional(v.string()),
    items: v.array(
      v.object({
        value: v.string(),
        label: v.string(),
        context: v.optional(v.string()),
      }),
    ),
  }),
  v.object({
    kind: v.literal("framework"),
    title: v.string(),
    caption: v.optional(v.string()),
    nodes: v.array(
      v.object({
        label: v.string(),
        detail: v.string(),
      }),
    ),
  }),
  v.object({
    kind: v.literal("flow"),
    title: v.string(),
    caption: v.optional(v.string()),
    steps: v.array(
      v.object({
        stage: v.string(),
        detail: v.string(),
        arrowLabel: v.optional(v.string()),
      }),
    ),
  }),
);

export const briefExplainerStoredValidator = v.union(
  v.object({
    kind: v.literal("graphic"),
    afterHeading: v.string(),
    graphic: editorialGraphicValidator,
  }),
  v.object({
    kind: v.literal("plate"),
    afterHeading: v.string(),
    title: v.string(),
    caption: v.string(),
    alt: v.string(),
    storageId: v.id("_storage"),
  }),
);

export const briefExplainerResolvedValidator = v.union(
  v.object({
    kind: v.literal("graphic"),
    afterHeading: v.string(),
    graphic: editorialGraphicValidator,
  }),
  v.object({
    kind: v.literal("plate"),
    afterHeading: v.string(),
    title: v.string(),
    caption: v.string(),
    alt: v.string(),
    imageUrl: v.string(),
  }),
);

export const articleDoc = v.object({
  find: v.optional(v.object({ id: v.id("finds"), vote: v.optional(findVote) })),
  _id: v.id("articles"),
  _creationTime: v.number(),
  userId: v.optional(v.string()),
  url: v.string(),
  title: v.string(),
  author: v.optional(v.string()),
  source: v.optional(v.string()),
  publishedAt: v.optional(v.number()),
  excerpt: v.optional(v.string()),
  imageUrl: v.optional(v.string()),
  introArtAlt: v.optional(v.string()),
  briefAccent: v.optional(briefAccentValidator),
  briefVisuals: v.optional(v.array(briefExplainerResolvedValidator)),
  bodyHtml: v.string(),
  wordCount: v.number(),
  origin: v.optional(
    v.union(
      v.literal("saved"),
      v.literal("found"),
      v.literal("brief"),
      v.literal("bookmark"),
    ),
  ),
});

export const articleSummary = v.object({
  _id: v.id("articles"),
  _creationTime: v.number(),
  userId: v.optional(v.string()),
  url: v.string(),
  title: v.string(),
  author: v.optional(v.string()),
  source: v.optional(v.string()),
  publishedAt: v.optional(v.number()),
  excerpt: v.optional(v.string()),
  imageUrl: v.optional(v.string()),
  wordCount: v.number(),
});

export const searchCollectionValidator = v.union(
  v.literal("saved"),
  v.literal("bookmark"),
  v.literal("brief"),
  v.literal("magazine"),
  v.literal("highlight"),
);

export const searchTargetKindValidator = v.union(
  v.literal("article"),
  v.literal("magazinePiece"),
  v.literal("highlight"),
);

export const searchSubQueryValidator = v.object({
  type: v.union(v.literal("lex"), v.literal("vec"), v.literal("hyde")),
  query: v.string(),
});

export const briefFormatValidator = v.union(
  v.literal("deep_dive"),
  v.literal("debate_map"),
  v.literal("state_of_play"),
  v.literal("field_note"),
);

export const relatedDocumentValidator = v.object({
  sourceKey: v.string(),
  collection: searchCollectionValidator,
  articleId: v.optional(v.id("articles")),
  magazinePieceId: v.optional(v.id("magazinePieces")),
  magazineIssueNumber: v.optional(v.number()),
  magazinePieceSlug: v.optional(v.string()),
  title: v.string(),
  sourceLabel: v.optional(v.string()),
  score: v.number(),
});

export const relatedArticleValidator = relatedDocumentValidator.extend({
  url: v.optional(v.string()),
  author: v.optional(v.string()),
  imageUrl: v.optional(v.string()),
  publishedAt: v.optional(v.number()),
  wordCount: v.optional(v.number()),
  briefFormat: v.optional(briefFormatValidator),
});
