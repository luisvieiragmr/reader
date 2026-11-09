"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { collectFindsAction, prepareFindsAction } from "@/app/collect-finds";
import { AppChrome } from "@/components/app-chrome";
import { SavedArticleRow } from "@/components/saved-article-row";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

const SAVED_PREVIEW = 5;

export function HomeView() {
  const finds = useQuery(api.finds.list);
  const articles = useQuery(api.articles.list);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const preparing = useRef(false);
  const needsArticle = finds?.some((find) => !find.articleId) ?? false;

  useEffect(() => {
    if (!needsArticle || preparing.current) {
      return;
    }
    preparing.current = true;
    void prepareFindsAction().then((result) => {
      preparing.current = false;
      if ("error" in result) {
        setError(result.error);
      }
    });
  }, [needsArticle]);

  async function onCollect() {
    setPending(true);
    setMessage(null);
    setError(null);
    const result = await collectFindsAction();
    setPending(false);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setMessage(
      result.added === 0
        ? "No new matching articles."
        : `Added ${result.added} new ${result.added === 1 ? "article" : "articles"}.`,
    );
  }

  const preview = (articles ?? []).slice(0, SAVED_PREVIEW);

  return (
    <AppChrome>
      <section
        className="queue-frame mx-auto w-full flex-1 pb-28 pt-5 md:pb-36 md:pt-9"
        aria-label="Home"
      >
        <div className="mb-1.5 flex items-center justify-between gap-3 md:mb-3">
          <h2 className="queue-section-label mb-0">New</h2>
          <Button
            type="button"
            onClick={onCollect}
            disabled={pending}
            className="h-9 rounded-full px-4 text-sm md:h-11 md:px-5"
          >
            {pending ? "Finding…" : "Find articles"}
          </Button>
        </div>
        {message ? <p className="mb-2 text-sm text-white/55">{message}</p> : null}
        {error ? (
          <p className="mb-2 text-sm text-red-300" role="alert">
            {error}
          </p>
        ) : null}
        {finds === undefined ? (
          <div className="flex flex-col gap-4">
            <Skeleton className="h-12 rounded-xl bg-white/8" />
            <Skeleton className="h-12 rounded-xl bg-white/8" />
          </div>
        ) : finds.length === 0 ? (
          <p className="pt-2 text-[15px] leading-6 text-white/45 md:text-lg">
            No new articles yet.
          </p>
        ) : (
          <ul className="flex flex-col">
            {finds.map((find) =>
              find.articleId ? (
                <SavedArticleRow
                  key={find._id}
                  article={{
                    _id: find.articleId,
                    title: find.title,
                    imageUrl: find.imageUrl,
                  }}
                />
              ) : (
                <SavedArticleRow
                  key={find._id}
                  pending
                  article={{ _id: find._id, title: find.title }}
                />
              ),
            )}
          </ul>
        )}

        <div className="mb-1.5 mt-10 flex items-baseline justify-between gap-3 md:mb-3 md:mt-14">
          <h2 className="queue-section-label mb-0">Saved</h2>
          <Link href="/saved" className="text-sm text-white/55 hover:text-white md:text-base">
            All
          </Link>
        </div>
        {articles === undefined ? (
          <div className="flex flex-col gap-4">
            <Skeleton className="h-12 rounded-xl bg-white/8 md:h-16" />
            <Skeleton className="h-12 rounded-xl bg-white/8 md:h-16" />
          </div>
        ) : articles.length === 0 ? (
          <p className="pt-2 text-[15px] leading-6 text-white/45 md:text-lg">
            Nothing saved yet. Tap + to paste a URL.
          </p>
        ) : (
          <ul className="flex flex-col">
            {preview.map((article) => (
              <SavedArticleRow key={article._id} article={article} />
            ))}
          </ul>
        )}
      </section>
    </AppChrome>
  );
}
