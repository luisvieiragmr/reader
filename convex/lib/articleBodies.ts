import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

type ReadCtx = QueryCtx | MutationCtx;

/** Dual-read article body from `articleBodies`, falling back to legacy inline `articles.bodyHtml`. */
export async function readArticleBody(
  ctx: ReadCtx,
  article: Pick<Doc<"articles">, "_id" | "bodyHtml">,
): Promise<string> {
  const split = await ctx.db
    .query("articleBodies")
    .withIndex("by_articleId", (q) => q.eq("articleId", article._id))
    .unique();
  return split?.bodyHtml ?? article.bodyHtml ?? "";
}

/** Upsert an article's body into `articleBodies`. */
export async function writeArticleBody(
  ctx: MutationCtx,
  articleId: Id<"articles">,
  bodyHtml: string,
): Promise<void> {
  const existing = await ctx.db
    .query("articleBodies")
    .withIndex("by_articleId", (q) => q.eq("articleId", articleId))
    .unique();
  if (existing) {
    if (existing.bodyHtml !== bodyHtml) {
      await ctx.db.patch("articleBodies", existing._id, { bodyHtml });
    }
    return;
  }
  await ctx.db.insert("articleBodies", { articleId, bodyHtml });
}

/** Delete an article together with its split `articleBodies` document if present. */
export async function deleteArticleWithBody(
  ctx: MutationCtx,
  articleId: Id<"articles">,
): Promise<void> {
  const body = await ctx.db
    .query("articleBodies")
    .withIndex("by_articleId", (q) => q.eq("articleId", articleId))
    .unique();
  if (body) {
    await ctx.db.delete("articleBodies", body._id);
  }
  await ctx.db.delete("articles", articleId);
}
