"use client";

import { ArticleRow } from "@/components/article-row";
import type { ArticleSummary } from "@/lib/reader-api";
import type { Id } from "../../convex/_generated/dataModel";
import { hostOf } from "../../shared/text-clean";

type SavedArticleInput = {
  _id: Id<"articles"> | string;
  title: string;
  url?: string;
  author?: string;
  source?: string;
  excerpt?: string;
  imageUrl?: string;
  publishedAt?: number;
  wordCount?: number;
};

export function SavedArticleRow({
  article,
  pending = false,
}: {
  article: ArticleSummary | SavedArticleInput;
  pending?: boolean;
}) {
  const host = hostOf(article.url);
  const source = host || article.source || article.author || "Saved";

  return (
    <ArticleRow
      pending={pending}
      hideBookmark
      article={{
        title: article.title,
        href: `/read/${article._id}`,
        url: article.url,
        saved: true,
        source,
        host,
        imageUrl: article.imageUrl,
        excerpt: article.excerpt,
        publishedAt: article.publishedAt,
        wordCount: article.wordCount,
      }}
    />
  );
}
