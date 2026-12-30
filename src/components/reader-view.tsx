"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  ArrowUpRight,
  Bookmark,
  Highlighter,
  PanelRight,
  Sparkles,
} from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { useConvexAuth, useQuery } from "convex/react";
import Link from "next/link";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  createHighlightAction,
  deleteHighlightAction,
  setArticleSavedAction,
  setBriefFeedbackAction,
  updateHighlightAction,
} from "@/app/actions";
import { FindFeedback, useFindVote } from "@/components/find-feedback";
import { ArticleMarkdown } from "@/components/article-markdown";
import {
  BriefArticleBody,
  BriefIntroIllustration,
} from "@/components/brief-visuals";
import {
  useAppChromeOverride,
  useAppChromeProgress,
  type AppChromeOverride,
  type ReaderMobileAction,
} from "@/components/app-chrome";
import {
  AppearanceControls,
  ReaderSidePanel,
} from "@/components/chrome/reader-side-panel";
import { HighlightPopover } from "@/components/highlight-popover";
import { ReaderHighlightsPanel } from "@/components/reader-highlights-panel";
import { useHighlightInteraction } from "@/components/use-highlight-interaction";
import {
  refreshArticleHighlights,
  type SelectionAnchor,
} from "@/lib/highlight-anchoring";
import { mergeHighlights } from "@/lib/optimistic-highlights";
import { flashHighlightMark } from "@/lib/highlight-interaction";
import type {
  ArticleDetail,
  ArticleHighlight,
  BriefProvenance,
  HighlightColor,
  RelatedDocument,
} from "@/lib/reader-api";
import {
  canBookmarkArticle,
  isArticleBookmarked,
  isBriefArticle,
} from "@/lib/reader-bookmark";
import {
  filterRelatedDocuments,
  relatedCollectionLabel,
  type RelatedArticleItem,
} from "@/lib/related-articles";
import { briefFormatLabel, briefSlotLabel } from "../../shared/research-subject";
import { cleanDisplayText, hostOf } from "../../shared/text-clean";

const PROGRESS_MARKS = [25, 50, 80] as const;

type ReadingSignal = {
  articleId: string;
  opened: boolean;
  maxProgress: number;
};

type ReadingSession = {
  articleId: string;
  holders: number;
  cancelDispose: number | null;
  maxProgress: number;
  sentProgress: number;
  opened: boolean;
  flushing: boolean;
  again: boolean;
  send: (signal: ReadingSignal) => Promise<null>;
};

const sessions = new Map<string, ReadingSession>();

function measureArticleProgress(body: HTMLElement): number {
  const rect = body.getBoundingClientRect();
  const viewport = window.innerHeight;
  if (rect.height <= 0 || viewport <= 0) {
    return 0;
  }
  if (rect.bottom <= 0 || rect.top >= viewport) {
    return 0;
  }
  const seen = Math.min(rect.height, Math.max(0, viewport - rect.top));
  const ratio = seen / rect.height;
  if (ratio >= 0.995) {
    return 100;
  }
  return Math.min(100, Math.floor(ratio * 100));
}

function flush(session: ReadingSession) {
  if (session.flushing) {
    session.again = true;
    return;
  }
  const maxProgress = session.maxProgress;
  const opened = session.opened;
  if (!opened && maxProgress <= session.sentProgress) {
    return;
  }

  session.flushing = true;
  session.opened = false;
  void session
    .send({
      articleId: session.articleId,
      opened,
      maxProgress,
    })
    .then(() => {
      session.sentProgress = Math.max(session.sentProgress, maxProgress);
    })
    .catch(() => {
      if (opened) {
        session.opened = true;
      }
    })
    .finally(() => {
      session.flushing = false;
      if (session.again) {
        session.again = false;
        flush(session);
      }
    });
}

function acquireSession(
  articleId: string,
  send: ReadingSession["send"],
) {
  let session = sessions.get(articleId);
  if (!session) {
    session = {
      articleId,
      holders: 0,
      cancelDispose: null,
      maxProgress: 0,
      sentProgress: -1,
      opened: true,
      flushing: false,
      again: false,
      send,
    };
    sessions.set(articleId, session);
  }
  session.send = send;
  if (session.cancelDispose !== null) {
    window.clearTimeout(session.cancelDispose);
    session.cancelDispose = null;
  }
  session.holders += 1;
  return session;
}

function releaseSession(session: ReadingSession) {
  session.holders -= 1;
  if (session.holders > 0) {
    return;
  }
  session.cancelDispose = window.setTimeout(() => {
    session.cancelDispose = null;
    if (session.holders > 0) {
      return;
    }
    flush(session);
    sessions.delete(session.articleId);
  }, 0);
}

function scrollTargets(element: HTMLElement): EventTarget[] {
  const targets: EventTarget[] = [window];
  let parent = element.parentElement;
  while (parent) {
    const overflow = getComputedStyle(parent).overflowY;
    if (overflow === "auto" || overflow === "scroll") {
      targets.push(parent);
    }
    parent = parent.parentElement;
  }
  return targets;
}

function watchReading(session: ReadingSession, body: HTMLElement) {
  let frame = 0;

  const noteProgress = () => {
    const next = measureArticleProgress(body);
    const previous = session.maxProgress;
    if (next <= previous) {
      return;
    }
    session.maxProgress = next;
    if (PROGRESS_MARKS.some((mark) => previous < mark && next >= mark)) {
      flush(session);
    }
  };

  const onScroll = () => {
    if (frame) {
      return;
    }
    frame = requestAnimationFrame(() => {
      frame = 0;
      noteProgress();
    });
  };

  const onVisibility = () => {
    if (document.visibilityState === "hidden") {
      noteProgress();
      flush(session);
    }
  };

  const onHide = () => {
    noteProgress();
    flush(session);
  };

  const targets = scrollTargets(body);
  for (const target of targets) {
    target.addEventListener("scroll", onScroll, { passive: true });
  }
  window.addEventListener("resize", onScroll);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", onHide);

  noteProgress();
  flush(session);

  return () => {
    for (const target of targets) {
      target.removeEventListener("scroll", onScroll);
    }
    window.removeEventListener("resize", onScroll);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", onHide);
    if (frame) {
      cancelAnimationFrame(frame);
    }
  };
}

function useReadingObserver(
  articleId: string,
  bodyRef: RefObject<HTMLElement | null>,
  onProgress?: (value: number) => void,
) {
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) {
      return;
    }
    const session = acquireSession(articleId, async (signal) => {
      const response = await fetch("/api/engagement", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(signal),
      });
      if (!response.ok) {
        throw new Error("Could not record engagement.");
      }
      return null;
    });
    const detach = watchReading(session, body);
    const report = () => {
      onProgress?.(measureArticleProgress(body));
    };
    report();
    const targets = scrollTargets(body);
    for (const target of targets) {
      target.addEventListener("scroll", report, { passive: true });
    }
    window.addEventListener("resize", report);
    return () => {
      detach();
      releaseSession(session);
      for (const target of targets) {
        target.removeEventListener("scroll", report);
      }
      window.removeEventListener("resize", report);
    };
  }, [articleId, bodyRef, onProgress]);
}

function sortHighlights(items: ArticleHighlight[]): ArticleHighlight[] {
  return [...items].sort(
    (a, b) =>
      a.startOffset - b.startOffset || a._creationTime - b._creationTime,
  );
}

function ReaderArticle({
  article,
  provenance = null,
  related = [],
  highlights,
  initialHighlightId,
  jumpRequest,
  highlightBusy,
  highlightError,
  onCreateHighlight,
  onUpdateHighlightColor,
  onDeleteHighlight,
  onProgress,
}: {
  article: ArticleDetail;
  provenance?: BriefProvenance | null;
  related?: RelatedArticleItem[];
  highlights: ArticleHighlight[];
  initialHighlightId?: string;
  jumpRequest: { id: string; seq: number } | null;
  highlightBusy: boolean;
  highlightError: string | null;
  onCreateHighlight: (input: {
    anchor: SelectionAnchor;
    color: HighlightColor;
  }) => Promise<boolean>;
  onUpdateHighlightColor: (
    id: string,
    color: HighlightColor,
  ) => Promise<boolean>;
  onDeleteHighlight: (id: string) => Promise<boolean>;
  onProgress?: (value: number) => void;
}) {
  const bodyRef = useRef<HTMLElement>(null);
  const jumpedInitialRef = useRef<string | null>(null);
  useReadingObserver(article._id, bodyRef, onProgress);
  const cleanTitle = cleanDisplayText(article.title);
  const findVote = useFindVote(article.find?.id, article.find?.vote);
  const showOriginal = !article.url.startsWith("urn:reader:");
  const originalLabel = hostOf(article.url) ?? article.url;
  const isBrief = isBriefArticle(article, provenance);
  const hasBriefVisuals = Boolean(
    isBrief && article.briefVisuals && article.briefVisuals.length > 0,
  );
  const briefIntroArtUrl = isBrief ? article.imageUrl : undefined;

  // The keyed article is discarded on navigation. Refresh in place between saves.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) {
      return;
    }
    refreshArticleHighlights(body, highlights);
  }, [article._id, highlights, article.briefVisuals]);

  // Jump to initial highlight from URL (?highlight=...) once applied.
  useEffect(() => {
    if (!initialHighlightId || jumpedInitialRef.current === initialHighlightId) {
      return;
    }
    const body = bodyRef.current;
    if (!body) {
      return;
    }
    if (!highlights.some((item) => item._id === initialHighlightId)) {
      return;
    }
    jumpedInitialRef.current = initialHighlightId;
    const frame = requestAnimationFrame(() => {
      flashHighlightMark(body, initialHighlightId);
    });
    return () => cancelAnimationFrame(frame);
  }, [initialHighlightId, highlights]);

  // Jump to a highlight requested from the sidebar.
  useEffect(() => {
    if (!jumpRequest) {
      return;
    }
    const body = bodyRef.current;
    if (!body) {
      return;
    }
    flashHighlightMark(body, jumpRequest.id);
  }, [jumpRequest]);

  const getTargets = useCallback(() => {
    const body = bodyRef.current;
    return body ? [{ key: article._id, element: body }] : [];
  }, [article._id]);

  const findHighlightById = useCallback(
    (id: string) => {
      if (id.startsWith("pending:")) return null;
      const found = highlights.find((item) => item._id === id);
      return found ? { targetKey: article._id, highlight: found } : null;
    },
    [article._id, highlights],
  );

  const {
    activePopover,
    popoverKey,
    closePopover,
    handleContainerClick,
    handleContainerKeyDown,
  } = useHighlightInteraction({
    getTargets,
    findHighlightById,
    busy: highlightBusy,
    resetKey: article._id,
  });

  return (
    <div className="article-measure w-full px-5 pb-28 pt-5 sm:px-6 md:pb-32 md:pt-7">
      <h1 className="article-title">{cleanTitle}</h1>
      {showOriginal || article.find ? (
        <HStack
          gap={3}
          hAlign={showOriginal ? "between" : "end"}
          vAlign="center"
          className="mt-3"
        >
          {showOriginal ? (
            <p className="article-meta min-w-0 flex-1">
              <a
                href={article.url}
                target="_blank"
                rel="noopener noreferrer"
                className="queue-focus inline-flex max-w-full items-center gap-1 rounded-sm transition-colors hover:text-primary"
              >
                <span className="truncate">{originalLabel}</span>
                <ArrowUpRight className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </p>
          ) : null}
          {article.find ? (
            <FindFeedback
              findId={article.find.id}
              title={cleanTitle}
              vote={article.find.vote}
              controller={findVote}
              source="top"
            />
          ) : null}
        </HStack>
      ) : null}

      {briefIntroArtUrl ? (
        <BriefIntroIllustration
          imageUrl={briefIntroArtUrl}
          alt={article.introArtAlt}
          title={cleanTitle}
          accent={article.briefAccent}
        />
      ) : null}

      <article
        key={article._id}
        ref={bodyRef}
        className={hasBriefVisuals ? "brief-article mt-7" : "article-body mt-7"}
        onClick={handleContainerClick}
        onKeyDown={handleContainerKeyDown}
      >
        {isBrief ? (
          <BriefArticleBody
            body={article.bodyHtml}
            visuals={article.briefVisuals}
            accent={article.briefAccent}
          />
        ) : (
          <ArticleMarkdown body={article.bodyHtml} formatBrief={false} />
        )}
      </article>

      {activePopover && popoverKey ? (
        <HighlightPopover
          key={popoverKey}
          state={activePopover}
          layout={activePopover.layout}
          busy={highlightBusy}
          error={highlightError}
          onCreate={(input) => {
            window.getSelection()?.removeAllRanges();
            closePopover();
            void onCreateHighlight(input);
          }}
          onUpdateColor={async (id, color) => {
            await onUpdateHighlightColor(id, color);
          }}
          onDelete={async (id) => {
            const ok = await onDeleteHighlight(id);
            if (ok) {
              closePopover();
            }
          }}
          onClose={closePopover}
        />
      ) : null}

      {provenance ? (
        <BriefProvenanceFooter
          articleId={article._id}
          provenance={provenance}
        />
      ) : null}

      {article.find ? (
        <HStack gap={2} vAlign="center" hAlign="center" className="mt-6">
          <Text color="secondary">More like this?</Text>
          <FindFeedback
            findId={article.find.id}
            title={cleanTitle}
            vote={article.find.vote}
            controller={findVote}
            source="bottom"
          />
        </HStack>
      ) : null}
      <RelatedArticlesFooter items={related} />
    </div>
  );
}

function RelatedArticlesFooter({ items }: { items: RelatedArticleItem[] }) {
  if (items.length === 0) {
    return null;
  }

  return (
    <VStack
      as="aside"
      gap={3}
      paddingBlockStart={6}
      aria-labelledby="related-articles-heading"
      className="mt-10 border-t border-border"
    >
      <Heading
        level={2}
        id="related-articles-heading"
        className="text-sm font-semibold tracking-tight text-foreground"
      >
        Related in your library
      </Heading>
      <VStack as="ul" gap={1} className="w-full">
        {items.map((item) => {
          const title = cleanDisplayText(item.title);
          const sourceLabel = item.sourceLabel
            ? cleanDisplayText(item.sourceLabel)
            : undefined;
          const collectionLabel = relatedCollectionLabel(item.collection);
          const showToken = item.collection !== "saved";

          return (
            <VStack as="li" key={item.sourceKey} className="w-full">
              <Link href={item.href} className="queue-row queue-focus">
                <VStack gap={1} className="min-w-0 flex-1">
                  <Text
                    as="span"
                    weight="medium"
                    maxLines={2}
                    hasTruncateTooltip={false}
                    className="text-sm leading-snug text-foreground"
                  >
                    {title}
                  </Text>
                  {sourceLabel || showToken ? (
                    <HStack gap={2} vAlign="center" wrap="wrap">
                      {showToken ? (
                        <Token
                          label={collectionLabel}
                          size="sm"
                          color="gray"
                        />
                      ) : null}
                      {sourceLabel ? (
                        <Text
                          as="span"
                          type="supporting"
                          maxLines={1}
                          hasTruncateTooltip={false}
                        >
                          {sourceLabel}
                        </Text>
                      ) : null}
                    </HStack>
                  ) : null}
                </VStack>
              </Link>
            </VStack>
          );
        })}
      </VStack>
    </VStack>
  );
}

function BriefProvenanceFooter({
  articleId,
  provenance,
}: {
  articleId: string;
  provenance: BriefProvenance;
}) {
  const [feedback, setFeedback] = useState<"helpful" | "dismissed" | undefined>(
    provenance.feedback,
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const supportArticles = provenance.supportArticles;

  async function onLessLikeThis() {
    if (pending || feedback === "dismissed") {
      return;
    }
    setPending(true);
    setError(null);
    const previous = feedback;
    setFeedback("dismissed");
    try {
      const result = await setBriefFeedbackAction(articleId, "dismissed");
      if ("error" in result) {
        setFeedback(previous);
        setError(result.error);
      }
    } catch (caught) {
      setFeedback(previous);
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not save brief feedback.",
      );
    } finally {
      setPending(false);
    }
  }

  const heading =
    supportArticles.length > 0
      ? `Based on ${supportArticles.length} ${supportArticles.length === 1 ? "article" : "articles"} you read`
      : provenance.slot
        ? `${briefSlotLabel(provenance.slot)} brief`
        : "Research brief context";

  return (
    <VStack
      as="aside"
      gap={3}
      paddingBlockStart={6}
      aria-labelledby="brief-provenance-heading"
      className="mt-10 border-t border-border"
    >
      <HStack gap={3} hAlign="between" vAlign="start" wrap="wrap">
        <VStack gap={1}>
          <HStack gap={2} vAlign="center" wrap="wrap">
            <Heading
              level={2}
              id="brief-provenance-heading"
              className="text-sm font-semibold tracking-tight text-foreground"
            >
              {heading}
            </Heading>
            {provenance.format ? (
              <Token
                label={briefFormatLabel(provenance.format)}
                size="sm"
                color="gray"
              />
            ) : null}
          </HStack>
          {provenance.subject ? (
            <Text as="p" type="supporting">
              Topic: {cleanDisplayText(provenance.subject)}
            </Text>
          ) : null}
        </VStack>
        {feedback === "dismissed" ? (
          <Text type="supporting" role="status">
            We&apos;ll show less like this
          </Text>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            label="Less like this"
            isLoading={pending}
            onClick={onLessLikeThis}
          />
        )}
      </HStack>
      {error ? (
        <Text as="p" className="text-sm text-destructive" role="alert">
          {error}
        </Text>
      ) : null}
      {supportArticles.length > 0 ? (
        <VStack as="ul" gap={2}>
          {supportArticles.map((item) => {
            const sourceLabel = item.source
              ? cleanDisplayText(item.source)
              : hostOf(item.url);
            return (
              <HStack
                as="li"
                key={item._id}
                gap={2}
                vAlign="center"
                wrap="wrap"
              >
                <Link
                  href={`/read/${item._id}`}
                  className="queue-focus rounded-sm text-sm font-medium text-foreground underline decoration-current/30 underline-offset-4 transition-colors hover:decoration-current/70"
                >
                  {cleanDisplayText(item.title)}
                </Link>
                {sourceLabel ? (
                  <Text type="supporting">{sourceLabel}</Text>
                ) : null}
              </HStack>
            );
          })}
        </VStack>
      ) : null}
    </VStack>
  );
}

export function ReaderView({
  article,
  provenance = null,
  initialHighlights = [],
  initialRelated = [],
  initialHighlightId,
  loadError = null,
}: {
  article: ArticleDetail | null;
  provenance?: BriefProvenance | null;
  initialHighlights?: ArticleHighlight[];
  initialRelated?: RelatedDocument[];
  initialHighlightId?: string;
  loadError?: string | null;
}) {
  const { isAuthenticated } = useConvexAuth();
  const liveRelated = useQuery(
    api.searchIndex.getRelatedArticles,
    isAuthenticated && article && initialRelated.length === 0
      ? { articleId: article._id as Id<"articles"> }
      : "skip",
  );
  const visibleRelated = useMemo(() => {
    if (!article) {
      return [];
    }
    const sourceItems =
      liveRelated !== undefined ? liveRelated : initialRelated;
    const excludeArticleIds = [
      article._id,
      ...(provenance?.supportArticles.map((item) => item._id) ?? []),
    ];
    return filterRelatedDocuments(sourceItems, {
      excludeArticleIds,
      limit: 5,
    });
  }, [article, initialRelated, liveRelated, provenance]);
  const [progress, setProgress] = useState(0);
  const serverBookmarked = isArticleBookmarked(article);
  const canBookmark = canBookmarkArticle(article, provenance);
  const [bookmarkOverride, setBookmarkOverride] = useState<{
    articleId: string;
    saved: boolean;
    baseline: boolean;
  } | null>(null);
  const [bookmarkPending, setBookmarkPending] = useState(false);
  const [bookmarkError, setBookmarkError] = useState<string | null>(null);
  const bookmarked =
    article &&
    bookmarkOverride?.articleId === article._id &&
    bookmarkOverride.baseline === serverBookmarked
      ? bookmarkOverride.saved
      : serverBookmarked;
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState("appearance");
  const [saved, setHighlights] = useState<ArticleHighlight[]>(() =>
    sortHighlights(initialHighlights),
  );
  const [pending, setPending] = useState<ArticleHighlight[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const highlights = useMemo(
    () => sortHighlights(mergeHighlights(saved, pending)),
    [saved, pending],
  );
  const [highlightBusy, setHighlightBusy] = useState(false);
  const [highlightError, setHighlightError] = useState<string | null>(null);
  const [jumpRequest, setJumpRequest] = useState<{
    id: string;
    seq: number;
  } | null>(null);

  const onProgress = useCallback((value: number) => {
    setProgress(value);
  }, []);

  const openPanel = useCallback((tab: string) => {
    setPanelTab(tab);
    setPanelOpen(true);
  }, []);

  const handleToggleBookmark = useCallback(async () => {
    if (!article || !canBookmark || bookmarkPending) {
      return;
    }
    const previous = bookmarked;
    const next = !previous;
    setBookmarkPending(true);
    setBookmarkError(null);
    setBookmarkOverride({
      articleId: article._id,
      saved: next,
      baseline: serverBookmarked,
    });
    try {
      const result = await setArticleSavedAction(article._id, next);
      if ("error" in result) {
        setBookmarkOverride({
          articleId: article._id,
          saved: previous,
          baseline: serverBookmarked,
        });
        setBookmarkError(result.error);
        return;
      }
      setBookmarkOverride({
        articleId: article._id,
        saved: result.saved,
        baseline: serverBookmarked,
      });
    } catch (caught) {
      setBookmarkOverride({
        articleId: article._id,
        saved: previous,
        baseline: serverBookmarked,
      });
      setBookmarkError(
        caught instanceof Error
          ? caught.message
          : next
            ? "Could not save that article."
            : "Could not remove that bookmark.",
      );
    } finally {
      setBookmarkPending(false);
    }
  }, [article, bookmarked, bookmarkPending, canBookmark, serverBookmarked]);

  const handleCreateHighlight = useCallback(
    async ({
      anchor,
      color,
    }: {
      anchor: SelectionAnchor;
      color: HighlightColor;
    }): Promise<boolean> => {
      if (!article) {
        return false;
      }
      const now = Date.now();
      const draft = {
        ...anchor,
        articleId: article._id,
        color,
        _id: "pending:" + crypto.randomUUID(),
        _creationTime: now,
        updatedAt: now,
      };
      setPending((items) => [...items, draft]);
      try {
        const result = await createHighlightAction({
          ...anchor,
          articleId: article._id,
          color,
        });
        if ("error" in result) {
          setSaveError(result.error || "Could not save highlight.");
          return false;
        }
        setHighlights((items) => mergeHighlights(items, [result.highlight]));
        return true;
      } catch {
        setSaveError("Could not save highlight.");
        return false;
      } finally {
        setPending((items) => items.filter((item) => item._id !== draft._id));
      }
    },
    [article],
  );

  const handleUpdateHighlightColor = useCallback(
    async (id: string, color: HighlightColor): Promise<boolean> => {
      setHighlightBusy(true);
      setHighlightError(null);
      const previous = saved.find((item) => item._id === id);
      if (!previous) {
        setHighlightBusy(false);
        return false;
      }
      setHighlights((current) =>
        current.map((item) => (item._id === id ? { ...item, color } : item)),
      );
      try {
        const result = await updateHighlightAction(id, {
          color,
          articleId: article?._id,
        });
        if ("error" in result) {
          setHighlights((items) => mergeHighlights(items, [previous]));
          setHighlightError(result.error);
          return false;
        }
        setHighlights((current) =>
          sortHighlights(
            current.map((item) => (item._id === id ? result.highlight : item)),
          ),
        );
        return true;
      } catch (caught) {
        setHighlights((items) => mergeHighlights(items, [previous]));
        setHighlightError(
          caught instanceof Error
            ? caught.message
            : "Could not update highlight.",
        );
        return false;
      } finally {
        setHighlightBusy(false);
      }
    },
    [article, saved],
  );

  const handleDeleteHighlight = useCallback(
    async (id: string): Promise<boolean> => {
      setHighlightBusy(true);
      setHighlightError(null);
      const previous = saved.find((item) => item._id === id);
      if (!previous) {
        setHighlightBusy(false);
        return false;
      }
      setHighlights((current) => current.filter((item) => item._id !== id));
      try {
        const result = await deleteHighlightAction(id, article?._id);
        if ("error" in result) {
          setHighlights((items) => mergeHighlights(items, [previous]));
          setHighlightError(result.error);
          return false;
        }
        return true;
      } catch (caught) {
        setHighlights((items) => mergeHighlights(items, [previous]));
        setHighlightError(
          caught instanceof Error
            ? caught.message
            : "Could not delete highlight.",
        );
        return false;
      } finally {
        setHighlightBusy(false);
      }
    },
    [article, saved],
  );

  const handleJumpToHighlight = useCallback((id: string) => {
    setPanelOpen(false);
    setJumpRequest((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  const panelTabs = useMemo(
    () => [
      {
        id: "highlights",
        label: "Highlights",
        content: (
          <ReaderHighlightsPanel
            highlights={highlights}
            onJumpToHighlight={handleJumpToHighlight}
            onUpdateColor={async (id, color) => {
              await handleUpdateHighlightColor(id, color);
            }}
            onDelete={async (id) => {
              await handleDeleteHighlight(id);
            }}
          />
        ),
      },
      {
        id: "appearance",
        label: "Appearance",
        content: <AppearanceControls />,
      },
      {
        id: "coreader",
        label: "Co-Reader",
        content: (
          <Text color="secondary" className="text-sm leading-relaxed">
            Co-Reader will live here. Ask about this article without leaving the
            page.
          </Text>
        ),
      },
    ],
    [
      highlights,
      handleJumpToHighlight,
      handleUpdateHighlightColor,
      handleDeleteHighlight,
    ],
  );

  const mobileActions = useMemo<ReaderMobileAction[]>(() => {
    const actions: ReaderMobileAction[] = [
      {
        id: "highlights",
        label: "Highlights",
        meta: highlights.length > 0 ? String(highlights.length) : undefined,
        icon: <Highlighter className="size-3.5" strokeWidth={1.8} />,
        onSelect: () => openPanel("highlights"),
      },
    ];
    if (canBookmark) {
      actions.push({
        id: "bookmark",
        label: "Bookmark",
        meta: bookmarkPending
          ? bookmarked
            ? "Saving…"
            : "Removing…"
          : bookmarked
            ? "Saved"
            : "Save",
        icon: (
          <Bookmark
            className="size-3.5"
            strokeWidth={1.8}
            fill={bookmarked ? "currentColor" : "none"}
          />
        ),
        active: bookmarked,
        disabled: bookmarkPending,
        onSelect: () => {
          void handleToggleBookmark();
        },
      });
    }
    actions.push(
      {
        id: "appearance",
        label: "Appearance",
        meta: "Aa",
        icon: <PanelRight className="size-3.5" strokeWidth={1.8} />,
        onSelect: () => openPanel("appearance"),
      },
      {
        id: "coreader",
        label: "Co-Reader",
        meta: "Ask",
        icon: <Sparkles className="size-3.5" strokeWidth={1.8} />,
        onSelect: () => openPanel("coreader"),
      },
    );
    return actions;
  }, [
    bookmarked,
    bookmarkPending,
    canBookmark,
    handleToggleBookmark,
    highlights.length,
    openPanel,
  ]);

  const chromeOverride = useMemo<AppChromeOverride>(
    () => ({
      mobileActions,
    }),
    [mobileActions],
  );

  useAppChromeOverride(chromeOverride);
  useAppChromeProgress(article ? progress : undefined);

  return (
    <div className="article-shell relative flex flex-1 flex-col">
      {bookmarkError ? (
        <VStack className="article-measure w-full px-5 pt-3 sm:px-6">
          <Text as="p" className="text-sm text-destructive" role="alert">
            {bookmarkError}
          </Text>
        </VStack>
      ) : null}
      {loadError ? (
        <div className="article-measure w-full px-4 pb-28 pt-16 text-center sm:px-6 md:pb-32">
          <h1 className="article-title mb-3">Could not open this article</h1>
          <p className="article-meta" role="alert">
            {loadError}
          </p>
        </div>
      ) : article ? (
        <ReaderArticle
          article={article}
          provenance={provenance}
          related={visibleRelated}
          highlights={highlights}
          initialHighlightId={initialHighlightId}
          jumpRequest={jumpRequest}
          highlightBusy={highlightBusy}
          highlightError={highlightError}
          onCreateHighlight={handleCreateHighlight}
          onUpdateHighlightColor={handleUpdateHighlightColor}
          onDeleteHighlight={handleDeleteHighlight}
          onProgress={onProgress}
        />
      ) : (
        <div className="article-measure w-full px-4 pb-28 pt-16 text-center sm:px-6 md:pb-32">
          <h1 className="article-title mb-3">Article not found</h1>
          <p className="article-meta">It may have been removed from your queue.</p>
        </div>
      )}

      {saveError && (
        <button
          type="button"
          className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-surface px-4 py-3 text-primary shadow-lg"
          onClick={() => setSaveError(null)}
        >
          <span role="alert">{saveError}</span> · Dismiss
        </button>
      )}

      <ReaderSidePanel
        isOpen={panelOpen}
        onClose={() => setPanelOpen(false)}
        tabs={panelTabs}
        activeTab={panelTab}
        onTabChange={setPanelTab}
      />
    </div>
  );
}
