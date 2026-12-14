"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  collectArticlesNow,
  dismissFindAction,
  setBriefFeedbackAction,
} from "@/app/actions";
import { AppChrome } from "@/components/app-chrome";
import { ArticleRow } from "@/components/article-row";
import {
  PageFrame,
  SectionHeader,
} from "@/components/chrome/primitives";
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

function HighlightCard({
  find,
  eager = false,
}: {
  find: Find;
  eager?: boolean;
}) {
  const [failedImage, setFailedImage] = useState<string>();
  const imageUrl = find.imageUrl;
  const hasImage = Boolean(imageUrl) && failedImage !== imageUrl;
  const title = cleanDisplayText(find.title);

  return (
    <Link
      href={find.articleId ? `/read/${find.articleId}` : find.url}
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
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : null}
      <span
        className="queue-highlight-scrim"
        data-plain={hasImage ? undefined : "true"}
      >
        <h3
          className={
            hasImage
              ? "queue-highlight-title"
              : "queue-highlight-title text-foreground"
          }
        >
          {title}
        </h3>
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
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [dismissedBriefIds, setDismissedBriefIds] = useState<string[]>([]);
  const allBriefs = briefs.length > 0 ? briefs : brief ? [brief] : [];
  const visibleBriefs = allBriefs.filter(
    (item) => !dismissedBriefIds.includes(item._id),
  );
  const visibleFinds = finds.filter((find) => !dismissedIds.includes(find._id));
  const pendingKey = visibleFinds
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

  async function onDismissFind(findId: string) {
    setError(null);
    setDismissedIds((prev) =>
      prev.includes(findId) ? prev : [...prev, findId],
    );
    try {
      const result = await dismissFindAction(findId);
      if ("error" in result) {
        setDismissedIds((prev) => prev.filter((id) => id !== findId));
        setError(result.error);
        return;
      }
      router.refresh();
    } catch (caught) {
      setDismissedIds((prev) => prev.filter((id) => id !== findId));
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not dismiss that article.",
      );
    }
  }

  async function onDismissBrief(articleId: string) {
    setError(null);
    setDismissedBriefIds((prev) =>
      prev.includes(articleId) ? prev : [...prev, articleId],
    );
    try {
      const result = await setBriefFeedbackAction(articleId, "dismissed");
      if ("error" in result) {
        setDismissedBriefIds((prev) => prev.filter((id) => id !== articleId));
        setError(result.error);
        return;
      }
      router.refresh();
    } catch (caught) {
      setDismissedBriefIds((prev) => prev.filter((id) => id !== articleId));
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not dismiss that brief.",
      );
    }
  }

  const highlights = selectHighlights(visibleFinds, HIGHLIGHT_COUNT);
  const highlightIds = new Set(highlights.map((find) => find._id));
  const listFinds = visibleFinds.filter((find) => !highlightIds.has(find._id));
  const hasArticleItems = visibleBriefs.length > 0 || listFinds.length > 0;
  const showArticlesSection =
    hasArticleItems ||
    visibleFinds.length === 0 ||
    showFindButton ||
    Boolean(message) ||
    Boolean(error);

  return (
    <AppChrome>
      <PageFrame label="Home" className="gap-6 sm:gap-8">
        <Heading level={1} className="sr-only text-3xl">
          Home
        </Heading>

        <VStack
          as="section"
          gap={0}
          aria-labelledby="highlights-heading"
          className="min-w-0"
        >
          <Heading
            level={2}
            id="highlights-heading"
            className="sr-only text-2xl font-semibold tracking-tight"
          >
            Highlights
          </Heading>
          {highlights.length ? (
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
                    eager={index === 0}
                  />
                ))}
              </div>
            </div>
          ) : (
            <VStack gap={2} paddingBlock={5} hAlign="start">
              <Text color="secondary">
                Highlights from your sources will appear here.
              </Text>
              <Button
                as={Link}
                href="/settings"
                label="Edit topics and sources"
                variant="ghost"
                size="sm"
              />
            </VStack>
          )}
        </VStack>

        {/* Continue reading — reserved slot for engagement.maxProgress cards */}

        {showArticlesSection && (
          <VStack as="section" gap={2} aria-labelledby="for-you-heading">
            <SectionHeader
              id="for-you-heading"
              title="For you"
              href={!showFindButton ? "/briefs" : undefined}
              actionLabel={!showFindButton ? "All briefs →" : undefined}
              action={
                showFindButton ? (
                  <HStack gap={3} vAlign="center">
                    <Link
                      href="/briefs"
                      className="queue-focus rounded-sm text-xs text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <Text color="inherit" className="text-xs">
                        All briefs →
                      </Text>
                    </Link>
                    <Button
                      label={pending ? "Finding…" : "Find articles"}
                      onClick={onCollect}
                      isLoading={pending}
                      variant="ghost"
                      size="sm"
                    />
                  </HStack>
                ) : undefined
              }
            />
            {message && (
              <Text as="p" type="supporting" role="status">
                {message}
              </Text>
            )}
            {error && (
              <Text as="p" className="text-destructive" role="alert">
                {error}
              </Text>
            )}
            {hasArticleItems ? (
              <VStack as="ul" gap={0}>
                {visibleBriefs.map((item) => {
                  const baseSource = item.source || "Brief";
                  const sourceLabel = item.format
                    ? `${baseSource} · ${briefFormatLabel(item.format)}`
                    : baseSource;
                  return (
                    <ArticleRow
                      key={item._id}
                      onDismiss={() => onDismissBrief(item._id)}
                      article={{
                        title: item.title,
                        href: `/read/${item._id}`,
                        url: item.url,
                        saved: articles.some(
                          (article) => article.url === item.url,
                        ),
                        source: sourceLabel,
                        host: hostOf(item.url),
                        imageUrl: item.imageUrl,
                        excerpt: item.excerpt,
                        publishedAt: item.publishedAt,
                        wordCount: item.wordCount,
                      }}
                    />
                  );
                })}
                {listFinds.map((find) => (
                  <ArticleRow
                    key={find._id}
                    findId={find._id}
                    onDismiss={() => onDismissFind(find._id)}
                    article={{
                      title: find.title,
                      href: find.articleId
                        ? `/read/${find.articleId}`
                        : find.url,
                      url: find.url,
                      saved:
                        find.status === "saved" ||
                        articles.some(
                          (article) =>
                            article.url === find.url ||
                            article._id === find.articleId,
                        ),
                      source: find.host,
                      host: find.host,
                      imageUrl: find.imageUrl,
                      excerpt: find.excerpt,
                      publishedAt: find.publishedAt,
                    }}
                  />
                ))}
              </VStack>
            ) : (
              <VStack paddingBlock={6}>
                <Text color="secondary">
                  {visibleFinds.length > 0
                    ? "Everything new is highlighted above."
                    : "No new articles yet."}
                </Text>
              </VStack>
            )}
          </VStack>
        )}

        <VStack as="section" gap={2} aria-labelledby="saved-heading">
          <SectionHeader
            id="saved-heading"
            title="Saved"
            href="/saved"
            actionLabel="See all →"
          />
          {articles.length ? (
            <VStack as="ul" gap={0}>
              {articles.slice(0, 5).map((article) => (
                <ArticleRow
                  key={article._id}
                  article={{
                    ...article,
                    href: `/read/${article._id}`,
                    url: article.url,
                    saved: true,
                    source: article.author || article.source || "Saved article",
                    host: hostOf(article.url),
                    imageUrl: article.imageUrl,
                  }}
                />
              ))}
            </VStack>
          ) : (
            <VStack paddingBlock={6}>
              <Text color="secondary">
                Nothing saved yet. Tap + to paste a URL.
              </Text>
            </VStack>
          )}
        </VStack>
      </PageFrame>
    </AppChrome>
  );
}
