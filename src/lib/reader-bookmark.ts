import type { ArticleDetail, BriefProvenance } from "@/lib/reader-api";

type BookmarkableArticle = Pick<ArticleDetail, "origin" | "url">;

export function isBriefArticle(
  article: BookmarkableArticle | null | undefined,
  provenance?: BriefProvenance | null,
): boolean {
  if (!article) {
    return false;
  }
  return (
    article.origin === "brief" ||
    article.url.startsWith("urn:reader:brief:") ||
    Boolean(provenance)
  );
}

export function canBookmarkArticle(
  article: BookmarkableArticle | null | undefined,
  provenance?: BriefProvenance | null,
): boolean {
  if (!article) {
    return false;
  }
  return !isBriefArticle(article, provenance);
}

export function isArticleBookmarked(
  article: BookmarkableArticle | null | undefined,
): boolean {
  if (!article) {
    return false;
  }
  return (
    article.origin === undefined ||
    article.origin === "saved" ||
    article.origin === "bookmark"
  );
}
