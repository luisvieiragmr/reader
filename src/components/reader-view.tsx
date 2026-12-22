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
import Link from "next/link";
import {
  createHighlightAction,
  deleteHighlightAction,
  setBriefFeedbackAction,
  updateHighlightAction,
} from "@/app/actions";
import { ArticleMarkdown } from "@/components/article-markdown";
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
import {
  HighlightPopover,
  type HighlightPopoverState,
} from "@/components/highlight-popover";
import { ReaderHighlightsPanel } from "@/components/reader-highlights-panel";
import {
  applyHighlights,
  extractSelectionAnchor,
  unwrapHighlights,
  type SelectionAnchor,
} from "@/lib/highlight-anchoring";
import type {
  ArticleDetail,
  ArticleHighlight,
  BriefProvenance,
  HighlightColor,
} from "@/lib/reader-api";
import { briefFormatLabel, briefSlotLabel } from "../../shared/research-subject";
import { cleanDisplayText, hostOf } from "../../shared/text-clean";

const PROGRESS_MARKS = [25, 50, 80] as const;
const FLUSH_INTERVAL_MS = 15_000;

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

function sortHighlights(items: ArticleHighlight[]): ArticleHighlight[] {
  return [...items].sort(
    (a, b) =>
      a.startOffset - b.startOffset || a._creationTime - b._creationTime,
  );
}

function flashMark(root: HTMLElement, highlightId: string) {
  const escaped =
    typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(highlightId)
      : highlightId.replace(/"/g, '\\"');
  const marks = Array.from(
    root.querySelectorAll<HTMLElement>(`mark[data-highlight-id="${escaped}"]`),
  );
  const first = marks[0];
  if (!first) {
    return;
  }
  first.scrollIntoView({ behavior: "smooth", block: "center" });
  for (const mark of marks) {
    mark.setAttribute("data-highlight-flash", "true");
  }
  window.setTimeout(() => {
    for (const mark of marks) {
      mark.removeAttribute("data-highlight-flash");
    }
  }, 1400);
}

function ReaderArticle({
  article,
  provenance = null,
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
  const [popover, setPopover] = useState<HighlightPopoverState | null>(null);
  const jumpedInitialRef = useRef<string | null>(null);
  useReadingObserver(article._id, bodyRef, onProgress);
  const showOriginal = !article.url.startsWith("urn:reader:");
  const originalLabel = hostOf(article.url) ?? article.url;
  const isBrief =
    article.origin === "brief" ||
    article.url.startsWith("urn:reader:brief:") ||
    Boolean(provenance);

  // Apply and cleanly unwrap DOM <mark> highlights around the memoized markdown tree.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) {
      return;
    }
    applyHighlights(body, highlights);
    return () => {
      unwrapHighlights(body);
    };
  }, [article._id, highlights]);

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
      flashMark(body, initialHighlightId);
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
    flashMark(body, jumpRequest.id);
  }, [jumpRequest]);

  // Keep open existing-highlight popover in sync with latest highlight data.
  const activePopover = useMemo<HighlightPopoverState | null>(() => {
    if (!popover) {
      return null;
    }
    if (popover.kind === "selection") {
      return popover;
    }
    const latest = highlights.find((item) => item._id === popover.highlight._id);
    if (!latest) {
      return null;
    }
    return { ...popover, highlight: latest };
  }, [popover, highlights]);

  // Detect text selection inside the article body to show the highlight toolbar.
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) {
      return;
    }
    let timer = 0;

    const inspectSelection = () => {
      const activeEl = document.activeElement;
      if (activeEl instanceof Element && activeEl.closest(".highlight-popover")) {
        return;
      }
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        setPopover((current) =>
          current?.kind === "selection" ? null : current,
        );
        return;
      }
      const range = selection.getRangeAt(0);
      const anchor = extractSelectionAnchor(body, range);
      if (!anchor) {
        setPopover((current) =>
          current?.kind === "selection" ? null : current,
        );
        return;
      }
      const primaryRect = range.getBoundingClientRect();
      const rect =
        primaryRect.width > 0 || primaryRect.height > 0
          ? primaryRect
          : range.getClientRects()[0];
      if (!rect) {
        return;
      }
      setPopover({
        kind: "selection",
        anchor,
        rect: {
          x: rect.left + rect.width / 2,
          top: rect.top,
          bottom: rect.bottom,
        },
      });
    };

    const scheduleInspect = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(inspectSelection, 120);
    };

    const onMouseUp = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(inspectSelection, 20);
    };

    body.addEventListener("mouseup", onMouseUp);
    body.addEventListener("touchend", scheduleInspect);
    document.addEventListener("selectionchange", scheduleInspect);

    return () => {
      window.clearTimeout(timer);
      body.removeEventListener("mouseup", onMouseUp);
      body.removeEventListener("touchend", scheduleInspect);
      document.removeEventListener("selectionchange", scheduleInspect);
    };
  }, [article._id]);

  const openMarkPopover = useCallback(
    (mark: Element) => {
      const id = mark.getAttribute("data-highlight-id");
      if (!id) {
        return;
      }
      const found = highlights.find((item) => item._id === id);
      if (!found) {
        return;
      }
      const rect = mark.getBoundingClientRect();
      setPopover({
        kind: "existing",
        highlight: found,
        rect: {
          x: rect.left + rect.width / 2,
          top: rect.top,
          bottom: rect.bottom,
        },
      });
    },
    [highlights],
  );

  const handleArticleClick = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed) {
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      const mark = target.closest("mark[data-highlight-id]");
      if (mark) {
        openMarkPopover(mark);
      }
    },
    [openMarkPopover],
  );

  const handleArticleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      const mark = target.closest("mark[data-highlight-id]");
      if (mark) {
        event.preventDefault();
        openMarkPopover(mark);
      }
    },
    [openMarkPopover],
  );

  const popoverKey = activePopover
    ? activePopover.kind === "existing"
      ? `existing:${activePopover.highlight._id}`
      : `selection:${activePopover.anchor.startOffset}:${activePopover.anchor.endOffset}`
    : null;

  return (
    <div className="article-measure w-full px-5 pb-28 pt-5 sm:px-6 md:pb-32 md:pt-7">
      <h1 className="article-title">{cleanDisplayText(article.title)}</h1>
      {showOriginal ? (
        <p className="article-meta mt-3">
          <a
            href={article.url}
            target="_blank"
            rel="noopener noreferrer"
            className="queue-focus inline-flex items-center gap-1 rounded-sm transition-colors hover:text-primary"
          >
            <span>{originalLabel}</span>
            <ArrowUpRight className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </p>
      ) : null}

      <article
        key={article._id}
        ref={bodyRef}
        className="article-body mt-7"
        onClick={handleArticleClick}
        onKeyDown={handleArticleKeyDown}
      >
        <ArticleMarkdown body={article.bodyHtml} formatBrief={isBrief} />
      </article>

      {activePopover && popoverKey ? (
        <HighlightPopover
          key={popoverKey}
          state={activePopover}
          busy={highlightBusy}
          error={highlightError}
          onCreate={async (input) => {
            const ok = await onCreateHighlight(input);
            if (ok) {
              window.getSelection()?.removeAllRanges();
              setPopover(null);
            }
          }}
          onUpdateColor={async (id, color) => {
            await onUpdateHighlightColor(id, color);
          }}
          onDelete={async (id) => {
            const ok = await onDeleteHighlight(id);
            if (ok) {
              setPopover(null);
            }
          }}
          onClose={() => setPopover(null)}
        />
      ) : null}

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
  initialHighlights = [],
  initialHighlightId,
  loadError = null,
}: {
  article: ArticleDetail | null;
  provenance?: BriefProvenance | null;
  initialHighlights?: ArticleHighlight[];
  initialHighlightId?: string;
  loadError?: string | null;
}) {
  const [progress, setProgress] = useState(0);
  const [bookmarked, setBookmarked] = useState(true);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState("appearance");
  const [highlights, setHighlights] = useState<ArticleHighlight[]>(() =>
    sortHighlights(initialHighlights),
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
      setHighlightBusy(true);
      setHighlightError(null);
      try {
        const result = await createHighlightAction({
          articleId: article._id,
          quote: anchor.quote,
          prefix: anchor.prefix || undefined,
          suffix: anchor.suffix || undefined,
          startOffset: anchor.startOffset,
          endOffset: anchor.endOffset,
          color,
        });
        if ("error" in result) {
          setHighlightError(result.error);
          return false;
        }
        setHighlights((current) => {
          const without = current.filter(
            (item) => item._id !== result.highlight._id,
          );
          return sortHighlights([...without, result.highlight]);
        });
        return true;
      } catch (caught) {
        setHighlightError(
          caught instanceof Error
            ? caught.message
            : "Could not save highlight.",
        );
        return false;
      } finally {
        setHighlightBusy(false);
      }
    },
    [article],
  );

  const handleUpdateHighlightColor = useCallback(
    async (id: string, color: HighlightColor): Promise<boolean> => {
      setHighlightBusy(true);
      setHighlightError(null);
      const previous = highlights;
      setHighlights((current) =>
        current.map((item) => (item._id === id ? { ...item, color } : item)),
      );
      try {
        const result = await updateHighlightAction(id, {
          color,
          articleId: article?._id,
        });
        if ("error" in result) {
          setHighlights(previous);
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
        setHighlights(previous);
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
    [article, highlights],
  );

  const handleDeleteHighlight = useCallback(
    async (id: string): Promise<boolean> => {
      setHighlightBusy(true);
      setHighlightError(null);
      const previous = highlights;
      setHighlights((current) => current.filter((item) => item._id !== id));
      try {
        const result = await deleteHighlightAction(id, article?._id);
        if ("error" in result) {
          setHighlights(previous);
          setHighlightError(result.error);
          return false;
        }
        return true;
      } catch (caught) {
        setHighlights(previous);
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
    [article, highlights],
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

  const mobileActions = useMemo<ReaderMobileAction[]>(
    () => [
      {
        id: "highlights",
        label: "Highlights",
        meta: highlights.length > 0 ? String(highlights.length) : undefined,
        icon: <Highlighter className="size-3.5" strokeWidth={1.8} />,
        onSelect: () => openPanel("highlights"),
      },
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
    [bookmarked, highlights.length, openPanel],
  );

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
