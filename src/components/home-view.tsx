"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { collectArticlesNow } from "@/app/actions";
import { ArticleRow, type ReadingArticle } from "@/components/article-row";
import { PageFrame } from "@/components/chrome/primitives";
import { imageSlot, resizedImage } from "@/lib/resized-image";
import {
  ApiError,
  readerApi,
  type ArticleSummary,
  type BriefSummary,
  type FindSummary,
} from "@/lib/reader-api";
import { briefFormatLabel } from "../../shared/research-subject";
import { cleanDisplayText, hostOf } from "../../shared/text-clean";

type Find = FindSummary;

type HomeSearchResult = {
  added: number;
  scheduled: boolean;
  async?: boolean;
};

type FeedItem = {
  key: string;
  findId?: string;
  rank: number;
  article: ReadingArticle;
};

const HIGHLIGHT_COUNT = 4;
const HIGHLIGHT_POOL_SIZE = 8;
const IMAGE_TIEBREAK_BONUS = 0.08;
const ASYNC_REFRESH_DELAYS_MS = [6_000, 16_000] as const;

let homeSearch: Promise<HomeSearchResult> | null = null;
const findOpens = new Map<string, Promise<{ added: number }>>();

function requestHomeSearch() {
  if (!homeSearch) {
    const task = readerApi<HomeSearchResult>("/api/search", {
      method: "POST",
      body: "{}",
    }).finally(() => {
      if (homeSearch === task) {
        homeSearch = null;
      }
    });
    homeSearch = task;
  }
  return homeSearch;
}

export function selectHighlights<
  T extends { _id: string; imageUrl?: string; score?: number },
>(finds: T[], limit = HIGHLIGHT_COUNT): T[] {
  if (finds.length <= limit) {
    return finds;
  }
  const pool = finds.slice(
    0,
    Math.min(finds.length, Math.max(limit, HIGHLIGHT_POOL_SIZE)),
  );
  const hasAnyScore = pool.some(
    (find) => typeof find.score === "number" && Number.isFinite(find.score),
  );
  const ranked = pool.map((find, index) => {
    const base =
      hasAnyScore && typeof find.score === "number" && Number.isFinite(find.score)
        ? find.score
        : hasAnyScore
          ? -1 - index * 0.05
          : (pool.length - index) * 0.05;
    const imageBonus = find.imageUrl ? IMAGE_TIEBREAK_BONUS : 0;
    return { find, index, composite: base + imageBonus };
  });
  ranked.sort((left, right) => {
    if (right.composite !== left.composite) {
      return right.composite - left.composite;
    }
    return left.index - right.index;
  });
  return ranked.slice(0, limit).map((entry) => entry.find);
}

function requestFindOpen(pendingKey: string) {
  const existing = findOpens.get(pendingKey);
  if (existing) {
    return existing;
  }
  const task = readerApi<{ added: number }>("/api/finds", {
    method: "POST",
    body: "{}",
  }).finally(() => {
    if (findOpens.get(pendingKey) === task) {
      findOpens.delete(pendingKey);
    }
  });
  findOpens.set(pendingKey, task);
  return task;
}

function buildMixedFeed({
  highlights,
  briefs,
  finds,
  articles,
}: {
  highlights: Find[];
  briefs: BriefSummary[];
  finds: Find[];
  articles: ArticleSummary[];
}): FeedItem[] {
  const seenUrls = new Set<string>();
  const seenArticleIds = new Set<string>();

  for (const highlight of highlights) {
    seenUrls.add(highlight.url);
    if (highlight.articleId) {
      seenArticleIds.add(highlight.articleId);
    }
  }

  const items: FeedItem[] = [];

  briefs.forEach((brief, index) => {
    if (seenArticleIds.has(brief._id) || seenUrls.has(brief.url)) {
      return;
    }
    seenArticleIds.add(brief._id);
    seenUrls.add(brief.url);
    const baseSource = brief.source || "Brief";
    const sourceLabel = brief.format
      ? `${baseSource} · ${briefFormatLabel(brief.format)}`
      : baseSource;
    items.push({
      key: `brief:${brief._id}`,
      rank: 100 - index * 14,
      article: {
        title: brief.title,
        href: `/read/${brief._id}`,
        url: brief.url,
        saved: articles.some((article) => article.url === brief.url),
        source: sourceLabel,
        host: hostOf(brief.url),
        imageUrl: brief.imageUrl,
        excerpt: brief.excerpt,
        publishedAt: brief.publishedAt ?? brief._creationTime,
        wordCount: brief.wordCount,
      },
    });
  });

  finds.forEach((find, index) => {
    if (
      seenUrls.has(find.url) ||
      (find.articleId && seenArticleIds.has(find.articleId))
    ) {
      return;
    }
    seenUrls.add(find.url);
    if (find.articleId) {
      seenArticleIds.add(find.articleId);
    }
    const scoreBoost =
      typeof find.score === "number" && Number.isFinite(find.score)
        ? Math.max(-10, Math.min(20, find.score * 10))
        : 0;
    const isSaved =
      find.status === "saved" ||
      articles.some(
        (article) =>
          article.url === find.url || article._id === find.articleId,
      );
    const findSourceLabel =
      find.discoveryKind === "adjacent"
        ? `${find.host} · ${find.discoveryNote || "Adjacent"}`
        : find.host;
    items.push({
      key: `find:${find._id}`,
      findId: find._id,
      rank: 96 - index * 7 + scoreBoost + (find.imageUrl ? 4 : 0),
      article: {
        title: find.title,
        href: find.articleId ? `/read/${find.articleId}` : find.url,
        url: find.url,
        saved: isSaved,
        source: findSourceLabel,
        host: find.host,
        imageUrl: find.imageUrl,
        excerpt: find.excerpt,
        publishedAt: find.publishedAt,
      },
    });
  });

  articles.forEach((article, index) => {
    if (seenArticleIds.has(article._id) || seenUrls.has(article.url)) {
      return;
    }
    seenArticleIds.add(article._id);
    seenUrls.add(article.url);
    const host = hostOf(article.url);
    items.push({
      key: `article:${article._id}`,
      rank: 93 - index * 7.5 + (article.imageUrl ? 3 : 0),
      article: {
        ...article,
        href: `/read/${article._id}`,
        url: article.url,
        saved: true,
        source: host || article.source || article.author || "Saved",
        host,
        imageUrl: article.imageUrl,
      },
    });
  });

  items.sort((a, b) => b.rank - a.rank);
  return items;
}

function HighlightCard({
  find,
  tone,
  eager = false,
}: {
  find: Find;
  tone: number;
  eager?: boolean;
}) {
  const [failedImage, setFailedImage] = useState<string>();
  const imageUrl = find.imageUrl;
  const hasImage = Boolean(imageUrl) && failedImage !== imageUrl;
  const title = cleanDisplayText(find.title);

  return (
    <Link
      href={find.articleId ? `/read/${find.articleId}` : find.url}
      data-tone={tone % 4}
      className="queue-focus queue-highlight-card"
    >
      {hasImage ? (
        // Article images can come from any of the user's source sites.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageUrl ? resizedImage(imageUrl, imageSlot.highlight) : ""}
          alt=""
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          onError={() => setFailedImage(imageUrl)}
          className="queue-card-art absolute inset-0 h-full w-full object-cover"
        />
      ) : null}
      <span className="queue-highlight-scrim">
        <h3 className="queue-highlight-title">{title}</h3>
      </span>
    </Link>
  );
}

export function HomeView({
  finds,
  articles,
  brief = null,
  briefs = [],
  loadError = null,
}: {
  finds: Find[];
  articles: ArticleSummary[];
  brief?: BriefSummary | null;
  briefs?: BriefSummary[];
  loadError?: string | null;
}) {
  const router = useRouter();
  const refresh = useRef(router.refresh);
  useEffect(() => {
    refresh.current = router.refresh;
  }, [router.refresh]);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(loadError);
  const allBriefs = briefs.length > 0 ? briefs : brief ? [brief] : [];
  const pendingKey = finds
    .filter((find) => !find.articleId)
    .map((find) => find._id)
    .join("\n");
  const showFindButton = process.env.NODE_ENV === "development";

  useEffect(() => {
    let cancelled = false;
    const refreshTimers: number[] = [];
    void requestHomeSearch()
      .then((result) => {
        if (cancelled) {
          return;
        }
        if (result.added > 0) {
          refresh.current();
          return;
        }
        if (result.scheduled && result.async) {
          for (const delayMs of ASYNC_REFRESH_DELAYS_MS) {
            refreshTimers.push(
              window.setTimeout(() => {
                if (!cancelled) {
                  refresh.current();
                }
              }, delayMs),
            );
          }
        }
      })
      .catch((caught: unknown) => {
        if (!cancelled) {
          setError(
            caught instanceof ApiError
              ? caught.message
              : "Could not collect articles.",
          );
        }
      });
    return () => {
      cancelled = true;
      for (const timer of refreshTimers) {
        window.clearTimeout(timer);
      }
    };
  }, []);

  useEffect(() => {
    if (!pendingKey) {
      return;
    }
    let cancelled = false;
    void requestFindOpen(pendingKey)
      .then((result) => {
        if (!cancelled && result.added > 0) {
          refresh.current();
        }
      })
      .catch((caught: unknown) => {
        if (!cancelled) {
          setError(
            caught instanceof ApiError
              ? caught.message
              : "Could not open those articles.",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [pendingKey]);

  async function onCollect() {
    setPending(true);
    setMessage(null);
    setError(null);
    try {
      const result = await collectArticlesNow();
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setMessage(
        result.added === 0
          ? "No new matching articles."
          : `Added ${result.added} new ${result.added === 1 ? "article" : "articles"}.`,
      );
      router.refresh();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not collect articles.",
      );
    } finally {
      setPending(false);
    }
  }

  const highlights = selectHighlights(finds, HIGHLIGHT_COUNT);
  const highlightIds = new Set(highlights.map((find) => find._id));
  const listFinds = finds.filter((find) => !highlightIds.has(find._id));
  const mixedFeed = buildMixedFeed({
    highlights,
    briefs: allBriefs,
    finds: listFinds,
    articles,
  });
  const hasAnyContent = highlights.length > 0 || mixedFeed.length > 0;

  return (
    <PageFrame label="Home" className="gap-6 sm:gap-7">
      <Heading level={1} className="sr-only text-3xl">
        Home
      </Heading>

        {message ? (
          <Text as="p" type="supporting" role="status">
            {message}
          </Text>
        ) : null}
        {error ? (
          <Text as="p" className="text-destructive" role="alert">
            {error}
          </Text>
        ) : null}

        {highlights.length > 0 ? (
          <VStack
            as="section"
            gap={0}
            aria-label="Highlights"
            className="min-w-0"
          >
            <div className="queue-highlights min-w-0">
              <div
                className="queue-highlight-scroller"
                aria-label="Highlighted articles"
                role="region"
              >
                {highlights.map((find, index) => (
                  <HighlightCard
                    key={find._id}
                    find={find}
                    tone={index}
                    eager={index === 0}
                  />
                ))}
              </div>
            </div>
          </VStack>
        ) : null}

        {mixedFeed.length > 0 ? (
          <VStack as="ul" gap={0.5} aria-label="Feed">
            {mixedFeed.map((item) => (
              <ArticleRow
                key={item.key}
                findId={item.findId}
                hideBookmark
                article={item.article}
              />
            ))}
          </VStack>
        ) : null}

        {!hasAnyContent ? (
          <VStack gap={3} paddingBlock={8} hAlign="start">
            <Text color="secondary">
              Add a source in Settings or tap + to save a URL.
            </Text>
            <Button
              as={Link}
              href="/settings"
              label="Edit topics and sources"
              variant="ghost"
              size="sm"
            />
          </VStack>
        ) : null}

      {showFindButton ? (
        <HStack gap={2} hAlign="end" vAlign="center">
          <Button
            label={pending ? "Finding…" : "Find articles"}
            onClick={onCollect}
            isLoading={pending}
            variant="ghost"
            size="sm"
          />
        </HStack>
      ) : null}
    </PageFrame>
  );
}
