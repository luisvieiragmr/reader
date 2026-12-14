"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { ArrowUpRight, Bookmark, PanelRight, Sparkles } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import Link from "next/link";
import { setBriefFeedbackAction } from "@/app/actions";
import { ArticleMarkdown } from "@/components/article-markdown";
import {
  AppChrome,
  ReaderBackButton,
  type ReaderMobileAction,
} from "@/components/app-chrome";
import {
  ChromeIconButton,
  ChromePill,
} from "@/components/chrome/primitives";
import {
  AppearanceControls,
  ReaderSidePanel,
} from "@/components/chrome/reader-side-panel";
import type { ArticleDetail, BriefProvenance } from "@/lib/reader-api";
import { briefFormatLabel, briefSlotLabel } from "../../shared/research-subject";
import {
  cleanDisplayText,
  formatReadTime,
  formatShortDateUtc,
  hostOf,
} from "../../shared/text-clean";

const PROGRESS_MARKS = [25, 50, 80] as const;
const FLUSH_INTERVAL_MS = 15_000;

function formatMetaParts(article: ArticleDetail): string[] {
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const raw of [article.source, article.author]) {
    const cleaned = raw ? cleanDisplayText(raw) : "";
    const key = cleaned.toLowerCase();
    if (cleaned && !seen.has(key)) {
      seen.add(key);
      parts.push(cleaned);
    }
  }
  const date = formatShortDateUtc(article.publishedAt);
  if (date) {
    parts.push(date);
  }
  const readTime = formatReadTime(article.wordCount);
  if (readTime) {
    parts.push(readTime);
  }
  return parts;
}

type ReadingSignal = {
  articleId: string;
  opened: boolean;
  dwellMs: number;
  maxProgress: number;
};

type ReadingSession = {
  articleId: string;
  holders: number;
  cancelDispose: number | null;
  unsentDwell: number;
  maxProgress: number;
  sentProgress: number;
  opened: boolean;
  flushing: boolean;
  again: boolean;
  visible: boolean;
  onScreen: boolean;
  counting: boolean;
  lastMark: number;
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

function accrue(session: ReadingSession, now: number) {
  if (session.counting) {
    session.unsentDwell += now - session.lastMark;
  }
  session.lastMark = now;
}

function flush(session: ReadingSession) {
  if (session.flushing) {
    session.again = true;
    return;
  }
  accrue(session, performance.now());
  const dwellMs = Math.max(0, Math.round(session.unsentDwell));
  const maxProgress = session.maxProgress;
  const opened = session.opened;
  if (!opened && dwellMs === 0 && maxProgress <= session.sentProgress) {
    return;
  }

  session.flushing = true;
  session.unsentDwell = Math.max(0, session.unsentDwell - dwellMs);
  session.opened = false;
  void session
    .send({
      articleId: session.articleId,
      opened,
      dwellMs,
      maxProgress,
    })
    .then(() => {
      session.sentProgress = Math.max(session.sentProgress, maxProgress);
    })
    .catch(() => {
      session.unsentDwell += dwellMs;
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
      unsentDwell: 0,
      maxProgress: 0,
      sentProgress: -1,
      opened: true,
      flushing: false,
      again: false,
      visible: false,
      onScreen: false,
      counting: false,
      lastMark: 0,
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
    accrue(session, performance.now());
    session.visible = document.visibilityState === "visible";
    session.counting = session.visible && session.onScreen;
    if (!session.visible) {
      flush(session);
    }
  };

  const onHide = () => {
    accrue(session, performance.now());
    session.visible = false;
    session.counting = false;
    flush(session);
  };

  const observer = new IntersectionObserver(([entry]) => {
    accrue(session, performance.now());
    session.onScreen = entry.isIntersecting;
    session.counting = session.visible && session.onScreen;
    noteProgress();
    if (session.onScreen && session.visible) {
      flush(session);
    }
  });

  const rect = body.getBoundingClientRect();
  session.visible = document.visibilityState === "visible";
  session.onScreen =
    rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
  session.lastMark = performance.now();
  session.counting = session.visible && session.onScreen;
  observer.observe(body);

  const targets = scrollTargets(body);
  for (const target of targets) {
    target.addEventListener("scroll", onScroll, { passive: true });
  }
  window.addEventListener("resize", onScroll);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", onHide);
  const interval = window.setInterval(() => {
    if (document.visibilityState !== "visible" || !session.onScreen) {
      return;
    }
    noteProgress();
    flush(session);
  }, FLUSH_INTERVAL_MS);

  noteProgress();
  if (session.counting) {
    flush(session);
  }

  return () => {
    observer.disconnect();
    for (const target of targets) {
      target.removeEventListener("scroll", onScroll);
    }
    window.removeEventListener("resize", onScroll);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", onHide);
    window.clearInterval(interval);
    if (frame) {
      cancelAnimationFrame(frame);
    }
    accrue(session, performance.now());
    session.counting = false;
    session.onScreen = false;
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

function ReaderArticle({
  article,
  provenance = null,
  onProgress,
}: {
  article: ArticleDetail;
  provenance?: BriefProvenance | null;
  onProgress?: (value: number) => void;
}) {
  const bodyRef = useRef<HTMLElement>(null);
  useReadingObserver(article._id, bodyRef, onProgress);
  const metaParts = formatMetaParts(article);
  const showOriginal = !article.url.startsWith("urn:reader:");

  return (
    <div className="article-measure w-full px-4 pb-28 pt-6 sm:px-6 md:pb-32 md:pt-8">
      <h1 className="article-title">{cleanDisplayText(article.title)}</h1>
      {(metaParts.length > 0 || showOriginal) && (
        <p className="article-meta mt-3 flex flex-wrap items-center gap-x-2 gap-y-1">
          {metaParts.map((part, index) => (
            <span key={`${part}-${index}`} className="inline-flex items-center gap-2">
              {index > 0 ? <span aria-hidden="true">·</span> : null}
              <span>{part}</span>
            </span>
          ))}
          {showOriginal ? (
            <span className="inline-flex items-center gap-2">
              {metaParts.length > 0 ? <span aria-hidden="true">·</span> : null}
              <a
                href={article.url}
                target="_blank"
                rel="noopener noreferrer"
                className="queue-focus inline-flex items-center gap-0.5 rounded-sm underline decoration-current/30 underline-offset-[0.2em] transition-colors hover:text-primary hover:decoration-current/70"
              >
                <span>Original</span>
                <ArrowUpRight className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </span>
          ) : null}
        </p>
      )}

      <article ref={bodyRef} className="article-body mt-7">
        <ArticleMarkdown body={article.bodyHtml} />
      </article>

      {provenance ? (
        <BriefProvenanceFooter
          articleId={article._id}
          provenance={provenance}
        />
      ) : null}
    </div>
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
  loadError = null,
}: {
  article: ArticleDetail | null;
  provenance?: BriefProvenance | null;
  loadError?: string | null;
}) {
  const [progress, setProgress] = useState(0);
  const [bookmarked, setBookmarked] = useState(true);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState("appearance");
  const onProgress = useCallback((value: number) => {
    setProgress(value);
  }, []);

  const openPanel = useCallback((tab: string) => {
    setPanelTab(tab);
    setPanelOpen(true);
  }, []);

  const panelTabs = useMemo(
    () => [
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
    [],
  );

  const mobileActions = useMemo<ReaderMobileAction[]>(
    () => [
      {
        id: "bookmark",
        label: "Bookmark",
        meta: bookmarked ? "Saved" : "Save",
        icon: (
          <Bookmark
            className="size-3.5"
            strokeWidth={1.8}
            fill={bookmarked ? "currentColor" : "none"}
          />
        ),
        onSelect: () => setBookmarked((value) => !value),
      },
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
    ],
    [bookmarked, openPanel],
  );

  return (
    <AppChrome
      progress={article ? progress : undefined}
      leftExtras={<ReaderBackButton />}
      rightExtras={
        <ChromePill>
          <ChromeIconButton
            aria-label="Bookmark article"
            aria-pressed={bookmarked}
            active={bookmarked}
            onClick={() => setBookmarked((value) => !value)}
          >
            <Bookmark
              className="size-3.5"
              strokeWidth={1.8}
              fill={bookmarked ? "currentColor" : "none"}
            />
          </ChromeIconButton>
          <ChromeIconButton
            aria-label="Ask Co-Reader"
            aria-pressed={panelOpen && panelTab === "coreader"}
            active={panelOpen && panelTab === "coreader"}
            onClick={() =>
              panelOpen && panelTab === "coreader"
                ? setPanelOpen(false)
                : openPanel("coreader")
            }
          >
            <Sparkles className="size-3.5" strokeWidth={1.8} />
          </ChromeIconButton>
          <ChromeIconButton
            aria-label="Toggle reading sidebar"
            aria-expanded={panelOpen && panelTab === "appearance"}
            active={panelOpen && panelTab === "appearance"}
            onClick={() =>
              panelOpen && panelTab === "appearance"
                ? setPanelOpen(false)
                : openPanel("appearance")
            }
          >
            <PanelRight className="size-3.5" strokeWidth={1.8} />
          </ChromeIconButton>
        </ChromePill>
      }
      mobileActions={mobileActions}
    >
      <div className="article-shell relative flex flex-1 flex-col">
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
            onProgress={onProgress}
          />
        ) : (
          <div className="article-measure w-full px-4 pb-28 pt-16 text-center sm:px-6 md:pb-32">
            <h1 className="article-title mb-3">Article not found</h1>
            <p className="article-meta">It may have been removed from your queue.</p>
          </div>
        )}

        <ReaderSidePanel
          isOpen={panelOpen}
          onClose={() => setPanelOpen(false)}
          tabs={panelTabs}
          activeTab={panelTab}
          onTabChange={setPanelTab}
        />
      </div>
    </AppChrome>
  );
}
