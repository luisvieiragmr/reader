"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import {
  ArrowUpRight,
  BookOpenText,
  Highlighter,
  Loader2,
  PanelRight,
  RefreshCw,
} from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  createMagazineHighlightAction,
  deleteHighlightAction,
  updateHighlightAction,
} from "@/app/actions";
import {
  useAppChromeOverride,
  type AppChromeOverride,
  type ReaderMobileAction,
} from "@/components/app-chrome";
import { ArticleMarkdown } from "@/components/article-markdown";
import { MagazineGraphic } from "@/components/magazine-graphic";
import {
  AppearanceControls,
  ReaderSidePanel,
} from "@/components/chrome/reader-side-panel";
import { ConvexAuthMismatch } from "@/components/convex-auth-mismatch";
import { HighlightPopover } from "@/components/highlight-popover";
import { ReaderHighlightsPanel } from "@/components/reader-highlights-panel";
import { useHighlightInteraction } from "@/components/use-highlight-interaction";
import {
  applyHighlights,
  unwrapHighlights,
  type SelectionAnchor,
} from "@/lib/highlight-anchoring";
import {
  flashHighlightMark,
  type HighlightTarget,
} from "@/lib/highlight-interaction";
import type {
  ArticleHighlight,
  HighlightColor,
  MagazinePieceHighlights,
} from "@/lib/reader-api";
import type {
  EditorialGraphic,
  MagazinePrintRole,
} from "../../shared/magazine-graphics";
import {
  DEFAULT_MAGAZINE_STYLE_SLUG,
  MAGAZINE_ART_STYLES,
} from "../../shared/magazine-styles";

const EMPTY_HIGHLIGHTS: ArticleHighlight[] = [];

type HighlightOverride =
  | { kind: "upsert"; pieceId: string; highlight: ArticleHighlight }
  | { kind: "color"; color: HighlightColor; baselineUpdatedAt: number }
  | { kind: "delete" };

function sortHighlights(items: ArticleHighlight[]): ArticleHighlight[] {
  return [...items].sort(
    (a, b) =>
      a.startOffset - b.startOffset || a._creationTime - b._creationTime,
  );
}

type IssueSummary = {
  _id: Id<"magazineIssues">;
  issueNumber: number;
  weekKey: string;
  title: string;
  dateLabel: string;
  publishedAt: number;
  status: "planning" | "writing" | "illustrating" | "ready" | "failed";
  artStyleSlug: string;
  artStyleName: string;
  coverInk: "light" | "dark";
  accentColor: string;
  coverUrl: string | null;
  coverAlt?: string;
  openQuestions?: string[];
  printStatus?: "idle" | "preparing" | "ready" | "failed";
  printPreparedAt?: number;
  printError?: string;
  error?: string;
  artError?: string;
};

type PieceSummary = {
  _id: Id<"magazinePieces">;
  position: number;
  slug: string;
  kind:
    | "commissioned"
    | "saved"
    | "bookmark"
    | "brief"
    | "find"
    | "marginalia";
  articleId?: Id<"articles">;
  title: string;
  byline?: string;
  sourceLabel?: string;
  sourceUrl?: string;
  bodyHtml: string;
  wordCount: number;
  artUrl: string | null;
  artAlt?: string;
  printRole?: MagazinePrintRole;
  printDeck?: string;
  pullQuote?: string;
  graphic?: EditorialGraphic;
  highlights?: Array<{
    quote: string;
    note?: string;
    articleTitle: string;
    source?: string;
  }>;
};

function formatIssueNumber(num: number): string {
  return String(num).padStart(2, "0");
}

function statusCopy(status: IssueSummary["status"], styleName: string): string {
  switch (status) {
    case "planning":
      return "Curating your week’s reading…";
    case "writing":
      return "Writing original weekend essays…";
    case "illustrating":
      return `Illustrating cover and plates in ${styleName}…`;
    case "failed":
      return "Edition generation failed.";
    default:
      return "";
  }
}

function tocRightLabel(piece: PieceSummary): string | null {
  if (piece.kind === "commissioned" || piece.kind === "marginalia") {
    return null;
  }
  if (piece.kind === "brief") {
    return "Brief";
  }
  return piece.byline || piece.sourceLabel || null;
}

function pieceMetaParts(piece: PieceSummary): {
  author?: string;
  source?: string;
  sourceUrl?: string;
} {
  if (piece.kind === "commissioned" || piece.kind === "marginalia") {
    return {};
  }
  if (piece.kind === "brief") {
    return { source: "Brief" };
  }
  return {
    author: piece.byline,
    source: piece.sourceLabel,
    sourceUrl: piece.sourceUrl,
  };
}

function MarginaliaBody({ piece }: { piece: PieceSummary }) {
  const items = piece.highlights ?? [];
  return (
    <section className="mag-column">
      <VStack as="ol" gap={8} className="list-none p-0">
        {items.map((item, idx) => (
          <li
            key={`${item.articleTitle}-${idx}`}
            className="border-t border-border pt-6 first:border-t-0 first:pt-0"
          >
            <blockquote className="article-body">“{item.quote}”</blockquote>
            {item.note ? (
              <p className="mt-3 border-l-2 border-[var(--mag-accent)] pl-4 font-serif text-[16px] italic leading-[1.6] text-muted-foreground">
                {item.note}
              </p>
            ) : null}
            <p className="article-meta mt-3">
              {item.articleTitle}
              {item.source ? ` · ${item.source}` : ""}
              {idx === items.length - 1 ? (
                <span aria-hidden="true" className="mag-end" />
              ) : null}
            </p>
          </li>
        ))}
      </VStack>
    </section>
  );
}

function MagazinePieceView({
  piece,
  highlights,
  registerRef,
  registerBodyRef,
  onBodyClick,
  onBodyKeyDown,
}: {
  piece: PieceSummary;
  highlights: ArticleHighlight[];
  registerRef: (slug: string, el: HTMLElement | null) => void;
  registerBodyRef: (pieceId: string, el: HTMLElement | null) => void;
  onBodyClick: (event: React.MouseEvent<HTMLElement>) => void;
  onBodyKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
}) {
  const bodyRef = useRef<HTMLElement | null>(null);
  const meta = pieceMetaParts(piece);
  const hasMeta = Boolean(meta.author || meta.source);

  const setBodyElement = useCallback(
    (el: HTMLElement | null) => {
      bodyRef.current = el;
      registerBodyRef(piece._id, el);
    },
    [piece._id, registerBodyRef],
  );

  // Apply and cleanly unwrap DOM <mark> highlights around the memoized markdown tree.
  useLayoutEffect(() => {
    if (piece.kind === "marginalia") {
      return;
    }
    const body = bodyRef.current;
    if (!body) {
      return;
    }
    applyHighlights(body, highlights);
    return () => {
      unwrapHighlights(body);
    };
  }, [piece._id, piece.kind, piece.bodyHtml, highlights]);

  return (
    <article
      id={piece.slug}
      ref={(el) => registerRef(piece.slug, el)}
      className="mag-piece"
    >
      {piece.artUrl ? (
        <figure className="mag-art">
          <section className="mag-art-frame">
            {/* Convex Storage signed artwork URL */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={piece.artUrl}
              alt={piece.artAlt || piece.title}
              loading="lazy"
              decoding="async"
              className="block h-auto w-full"
            />
          </section>
        </figure>
      ) : null}

      <header className="mag-piece-head">
        <h2 className="article-title">{piece.title}</h2>
        {piece.printDeck ? (
          <p className="mag-piece-deck">{piece.printDeck}</p>
        ) : null}
        {hasMeta ? (
          <p className="article-meta mt-3">
            {meta.author ? <span>{meta.author}</span> : null}
            {meta.author && meta.source ? (
              <span aria-hidden="true"> · </span>
            ) : null}
            {meta.source ? (
              meta.sourceUrl ? (
                <a
                  href={meta.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 underline decoration-border underline-offset-4 transition-colors hover:text-foreground"
                >
                  <span>{meta.source}</span>
                  <ArrowUpRight className="size-3.5" strokeWidth={1.6} />
                </a>
              ) : (
                <span>{meta.source}</span>
              )
            ) : null}
          </p>
        ) : null}
      </header>

      {piece.kind === "marginalia" ? (
        <MarginaliaBody piece={piece} />
      ) : (
        <section className="mag-column">
          <section
            ref={setBodyElement}
            className="article-body mag-prose"
            onClick={onBodyClick}
            onKeyDown={onBodyKeyDown}
          >
            <ArticleMarkdown
              body={piece.bodyHtml}
              formatBrief={
                piece.kind === "brief" || piece.kind === "commissioned"
              }
            />
          </section>
          {piece.graphic ? <MagazineGraphic graphic={piece.graphic} /> : null}
        </section>
      )}
    </article>
  );
}

type MagazineIssueData = {
  issue: IssueSummary;
  pieces: PieceSummary[];
};

export function MagazineReader({
  issueNumber,
  initialData,
  initialIssues,
  initialHighlightsByPiece,
  initialHighlightId,
  loadError = null,
}: {
  issueNumber?: number;
  initialData?: MagazineIssueData | null;
  initialIssues?: IssueSummary[];
  initialHighlightsByPiece?: MagazinePieceHighlights[];
  initialHighlightId?: string;
  loadError?: string | null;
}) {
  const router = useRouter();
  const { isLoading: isAuthLoading, isAuthenticated } = useConvexAuth();
  const [watchLive, setWatchLive] = useState(false);

  const isInitialIssueInProgress =
    initialData?.issue?.status === "planning" ||
    initialData?.issue?.status === "writing" ||
    initialData?.issue?.status === "illustrating" ||
    initialData?.issue?.printStatus === "preparing";
  const needsLiveIssue =
    watchLive || initialData === undefined || isInitialIssueInProgress;
  const needsLiveIssuesList =
    watchLive || initialIssues === undefined || isInitialIssueInProgress;

  const liveData = useQuery(
    api.magazine.getIssue,
    isAuthenticated && needsLiveIssue
      ? typeof issueNumber === "number"
        ? { issueNumber }
        : {}
      : "skip",
  );
  const liveIssues = useQuery(
    api.magazine.listIssues,
    isAuthenticated && needsLiveIssuesList ? {} : "skip",
  );
  const requestGeneration = useMutation(api.magazine.requestIssueGeneration);
  const regenerateArtwork = useMutation(api.magazine.regenerateIssueArtwork);

  const data = liveData !== undefined ? liveData : initialData;
  const allIssues = liveIssues !== undefined ? liveIssues : initialIssues;
  const issue = data?.issue ?? null;
  const pieces = useMemo(() => data?.pieces ?? [], [data?.pieces]);

  const needsLiveHighlights =
    Boolean(issue) &&
    (initialHighlightsByPiece === undefined ||
      issue?._id !== initialData?.issue?._id);
  const liveHighlightsByPiece = useQuery(
    api.highlights.listByMagazineIssue,
    isAuthenticated && issue && needsLiveHighlights
      ? { issueId: issue._id }
      : "skip",
  );

  const [activeSlug, setActiveSlug] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [regenBusy, setRegenBusy] = useState(false);
  const [selectedStyle, setSelectedStyle] = useState<string>("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState("highlights");
  const [highlightBusy, setHighlightBusy] = useState(false);
  const [highlightError, setHighlightError] = useState<string | null>(null);
  const [overrideState, setOverrideState] = useState<{
    issueId: string | null;
    entries: Record<string, HighlightOverride>;
  }>({ issueId: null, entries: {} });
  const [jumpRequest, setJumpRequest] = useState<{
    id: string;
    seq: number;
  } | null>(null);

  const pieceRefs = useRef<Map<string, HTMLElement>>(new Map());
  const pieceBodyRefs = useRef<Map<string, HTMLElement>>(new Map());
  const pagesRef = useRef<HTMLElement>(null);
  const jumpedInitialRef = useRef<string | null>(null);

  const activeOverrides = useMemo(
    () => (overrideState.issueId === (issue?._id ?? null) ? overrideState.entries : {}),
    [overrideState, issue?._id],
  );

  const setIssueOverrides = useCallback(
    (
      updater: (
        current: Record<string, HighlightOverride>,
      ) => Record<string, HighlightOverride>,
    ) => {
      const currentIssueId = issue?._id ?? null;
      setOverrideState((prev) => {
        const base = prev.issueId === currentIssueId ? prev.entries : {};
        return {
          issueId: currentIssueId,
          entries: updater(base),
        };
      });
    },
    [issue?._id],
  );

  const { highlightsByPiece, allIssueHighlights, highlightMetaById } =
    useMemo(() => {
      const baseList =
        liveHighlightsByPiece !== undefined
          ? liveHighlightsByPiece
          : (initialHighlightsByPiece ?? []);
      const map = new Map<string, ArticleHighlight[]>();
      for (const entry of baseList) {
        map.set(entry.pieceId, [...entry.highlights]);
      }

      // Apply optimistic created/updated highlights.
      for (const [id, override] of Object.entries(activeOverrides)) {
        if (override.kind !== "upsert") {
          continue;
        }
        const list = map.get(override.pieceId) ?? [];
        const existingIdx = list.findIndex((item) => item._id === id);
        if (existingIdx === -1) {
          list.push(override.highlight);
        } else if (
          override.highlight.updatedAt >= list[existingIdx]!.updatedAt
        ) {
          list[existingIdx] = override.highlight;
        }
        map.set(override.pieceId, list);
      }

      const pieceTitleById = new Map<string, string>();
      for (const piece of pieces) {
        pieceTitleById.set(piece._id, piece.title);
      }

      const finalMap = new Map<string, ArticleHighlight[]>();
      const flat: ArticleHighlight[] = [];
      const meta = new Map<
        string,
        { pieceId: string; pieceTitle: string; highlight: ArticleHighlight }
      >();

      const orderedPieceIds = [
        ...pieces.map((p) => p._id),
        ...Array.from(map.keys()).filter((id) => !pieceTitleById.has(id)),
      ];

      for (const pieceId of orderedPieceIds) {
        const raw = map.get(pieceId);
        if (!raw || raw.length === 0) {
          continue;
        }
        const merged: ArticleHighlight[] = [];
        for (const item of raw) {
          const override = activeOverrides[item._id];
          if (override?.kind === "delete") {
            continue;
          }
          const resolved =
            override?.kind === "color" &&
            item.updatedAt <= override.baselineUpdatedAt
              ? { ...item, color: override.color }
              : item;
          merged.push(resolved);
        }
        if (merged.length === 0) {
          continue;
        }
        const sorted = sortHighlights(merged);
        finalMap.set(pieceId, sorted);
        const pieceTitle = pieceTitleById.get(pieceId) ?? "";
        for (const hl of sorted) {
          flat.push(hl);
          meta.set(hl._id, { pieceId, pieceTitle, highlight: hl });
        }
      }

      return {
        highlightsByPiece: finalMap,
        allIssueHighlights: flat,
        highlightMetaById: meta,
      };
    }, [liveHighlightsByPiece, initialHighlightsByPiece, activeOverrides, pieces]);

  const registerRef = useCallback((slug: string, el: HTMLElement | null) => {
    if (el) {
      pieceRefs.current.set(slug, el);
    } else {
      pieceRefs.current.delete(slug);
    }
  }, []);

  const registerBodyRef = useCallback(
    (pieceId: string, el: HTMLElement | null) => {
      if (el) {
        pieceBodyRefs.current.set(pieceId, el);
      } else {
        pieceBodyRefs.current.delete(pieceId);
      }
    },
    [],
  );

  const getHighlightTargets = useCallback((): HighlightTarget[] => {
    const targets: HighlightTarget[] = [];
    for (const [key, element] of pieceBodyRefs.current.entries()) {
      targets.push({ key, element });
    }
    return targets;
  }, []);

  const findHighlightById = useCallback(
    (id: string) => {
      const found = highlightMetaById.get(id);
      return found
        ? { targetKey: found.pieceId, highlight: found.highlight }
        : null;
    },
    [highlightMetaById],
  );

  const {
    activePopover,
    popoverKey,
    closePopover,
    handleContainerClick,
    handleContainerKeyDown,
  } = useHighlightInteraction({
    getTargets: getHighlightTargets,
    findHighlightById,
    busy: highlightBusy,
    resetKey: issue?._id ?? "none",
  });

  const openPanel = useCallback((tab: string) => {
    setPanelTab(tab);
    setPanelOpen(true);
  }, []);

  const handleCreateHighlight = useCallback(
    async (
      pieceId: string,
      {
        anchor,
        color,
      }: {
        anchor: SelectionAnchor;
        color: HighlightColor;
      },
    ): Promise<boolean> => {
      if (!issue) {
        return false;
      }
      setHighlightBusy(true);
      setHighlightError(null);
      try {
        const result = await createMagazineHighlightAction({
          pieceId,
          quote: anchor.quote,
          prefix: anchor.prefix || undefined,
          suffix: anchor.suffix || undefined,
          startOffset: anchor.startOffset,
          endOffset: anchor.endOffset,
          color,
          issueNumber: issue.issueNumber,
        });
        if ("error" in result) {
          setHighlightError(result.error);
          return false;
        }
        setIssueOverrides((current) => ({
          ...current,
          [result.highlight._id]: {
            kind: "upsert",
            pieceId,
            highlight: result.highlight,
          },
        }));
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
    [issue, setIssueOverrides],
  );

  const handleUpdateHighlightColor = useCallback(
    async (id: string, color: HighlightColor): Promise<boolean> => {
      const meta = highlightMetaById.get(id);
      if (!meta || !issue) {
        return false;
      }
      setHighlightBusy(true);
      setHighlightError(null);
      const previousOverride = activeOverrides[id];
      setIssueOverrides((current) => ({
        ...current,
        [id]: {
          kind: "color",
          color,
          baselineUpdatedAt: meta.highlight.updatedAt,
        },
      }));
      try {
        const result = await updateHighlightAction(id, {
          color,
          articleId: meta.highlight.articleId,
          issueNumber: issue.issueNumber,
        });
        if ("error" in result) {
          setIssueOverrides((current) => {
            const next = { ...current };
            if (previousOverride) {
              next[id] = previousOverride;
            } else {
              delete next[id];
            }
            return next;
          });
          setHighlightError(result.error);
          return false;
        }
        setIssueOverrides((current) => ({
          ...current,
          [id]: {
            kind: "upsert",
            pieceId: meta.pieceId,
            highlight: result.highlight,
          },
        }));
        return true;
      } catch (caught) {
        setIssueOverrides((current) => {
          const next = { ...current };
          if (previousOverride) {
            next[id] = previousOverride;
          } else {
            delete next[id];
          }
          return next;
        });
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
    [activeOverrides, highlightMetaById, issue, setIssueOverrides],
  );

  const handleDeleteHighlight = useCallback(
    async (id: string): Promise<boolean> => {
      const meta = highlightMetaById.get(id);
      if (!issue) {
        return false;
      }
      setHighlightBusy(true);
      setHighlightError(null);
      const previousOverride = activeOverrides[id];
      setIssueOverrides((current) => ({
        ...current,
        [id]: { kind: "delete" },
      }));
      try {
        const result = await deleteHighlightAction(
          id,
          meta?.highlight.articleId,
          issue.issueNumber,
        );
        if ("error" in result) {
          setIssueOverrides((current) => {
            const next = { ...current };
            if (previousOverride) {
              next[id] = previousOverride;
            } else {
              delete next[id];
            }
            return next;
          });
          setHighlightError(result.error);
          return false;
        }
        return true;
      } catch (caught) {
        setIssueOverrides((current) => {
          const next = { ...current };
          if (previousOverride) {
            next[id] = previousOverride;
          } else {
            delete next[id];
          }
          return next;
        });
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
    [activeOverrides, highlightMetaById, issue, setIssueOverrides],
  );

  const handleJumpToHighlight = useCallback((id: string) => {
    setPanelOpen(false);
    setJumpRequest((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  // Jump to initial highlight from URL (?highlight=...) once applied.
  useEffect(() => {
    if (!initialHighlightId || jumpedInitialRef.current === initialHighlightId) {
      return;
    }
    const pages = pagesRef.current;
    if (!pages || !highlightMetaById.has(initialHighlightId)) {
      return;
    }
    jumpedInitialRef.current = initialHighlightId;
    const frame = requestAnimationFrame(() => {
      flashHighlightMark(pages, initialHighlightId);
    });
    return () => cancelAnimationFrame(frame);
  }, [initialHighlightId, highlightMetaById]);

  // Jump to a highlight requested from the sidebar.
  useEffect(() => {
    if (!jumpRequest) {
      return;
    }
    const pages = pagesRef.current;
    if (!pages) {
      return;
    }
    flashHighlightMark(pages, jumpRequest.id);
  }, [jumpRequest]);

  const panelTabs = useMemo(
    () => [
      {
        id: "highlights",
        label: "Highlights",
        content: (
          <ReaderHighlightsPanel
            highlights={allIssueHighlights}
            emptyDescription="Select any passage in this issue to save a highlight."
            itemContext={(item) => highlightMetaById.get(item._id)?.pieceTitle}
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
    ],
    [
      allIssueHighlights,
      highlightMetaById,
      handleJumpToHighlight,
      handleUpdateHighlightColor,
      handleDeleteHighlight,
    ],
  );

  const mobileActions = useMemo<ReaderMobileAction[] | undefined>(() => {
    if (!issue) {
      return undefined;
    }
    return [
      {
        id: "highlights",
        label: "Highlights",
        meta:
          allIssueHighlights.length > 0
            ? String(allIssueHighlights.length)
            : undefined,
        icon: <Highlighter className="size-3.5" strokeWidth={1.8} />,
        onSelect: () => openPanel("highlights"),
      },
      {
        id: "appearance",
        label: "Appearance",
        meta: "Aa",
        icon: <PanelRight className="size-3.5" strokeWidth={1.8} />,
        onSelect: () => openPanel("appearance"),
      },
      {
        id: "print-edition",
        label: "Print Edition (A5)",
        meta: "PDF",
        icon: <BookOpenText className="size-3.5" strokeWidth={1.8} />,
        onSelect: () => router.push(`/magazine/${issue.issueNumber}/print`),
      },
    ];
  }, [issue, allIssueHighlights.length, openPanel, router]);

  const chromeOverride = useMemo<AppChromeOverride>(
    () => (mobileActions ? { mobileActions } : {}),
    [mobileActions],
  );

  useAppChromeOverride(chromeOverride);

  useEffect(() => {
    const elements = Array.from(pieceRefs.current.values());
    if (elements.length === 0) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort(
            (a, b) =>
              Math.abs(a.boundingClientRect.top) -
              Math.abs(b.boundingClientRect.top),
          );
        if (visible[0]?.target.id) {
          setActiveSlug(visible[0].target.id);
        }
      },
      {
        rootMargin: "-18% 0px -55% 0px",
        threshold: 0.01,
      },
    );

    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [issue?._id, pieces.length]);

  async function onGenerateNewIssue(styleSlug?: string) {
    if (!isAuthenticated) {
      setActionError(
        isAuthLoading
          ? "Connecting to Convex… try again in a moment."
          : "Convex session is not connected yet. Reload the page and try again.",
      );
      return;
    }
    setBusy(true);
    setActionError(null);
    setWatchLive(true);
    try {
      const result = await requestGeneration(
        styleSlug ? { styleSlug } : {},
      );
      router.push(
        result.issueNumber === 1
          ? "/magazine"
          : `/magazine/${result.issueNumber}`,
      );
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Could not start generation.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function onRegenerateArt(targetIssue: IssueSummary) {
    if (!isAuthenticated) {
      setActionError(
        isAuthLoading
          ? "Connecting to Convex… try again in a moment."
          : "Convex session is not connected yet. Reload the page and try again.",
      );
      return;
    }
    setRegenBusy(true);
    setActionError(null);
    setWatchLive(true);
    try {
      await regenerateArtwork({
        issueId: targetIssue._id,
        styleSlug: selectedStyle || targetIssue.artStyleSlug,
      });
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Could not regenerate artwork.",
      );
    } finally {
      setRegenBusy(false);
    }
  }

  if (loadError && data === undefined) {
    return (
      <section className="magazine-reader" data-mag-style="bauhaus">
        <VStack
          gap={4}
          hAlign="center"
          vAlign="center"
          className="min-h-[calc(100svh-8rem)] px-6 text-center"
        >
          <Text as="p" className="max-w-md text-[14px] text-destructive" role="alert">
            {loadError}
          </Text>
          <Button
            label="Reload"
            variant="ghost"
            size="sm"
            onClick={() => router.refresh()}
          />
        </VStack>
      </section>
    );
  }

  // Loading state while Convex hydrates (only reached if server data wasn't preloaded)
  if (data === undefined || allIssues === undefined) {
    if (!isAuthLoading && !isAuthenticated) {
      return <ConvexAuthMismatch />;
    }
    return (
      <section className="magazine-reader" data-mag-style="bauhaus">
        <VStack
          gap={4}
          hAlign="center"
          vAlign="center"
          className="min-h-[calc(100svh-8rem)] px-6"
        >
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </VStack>
      </section>
    );
  }

  // Empty state: invite the user to generate Issue 01 in Bauhaus style
  if (!issue) {
    return (
      <section className="magazine-reader" data-mag-style="bauhaus">
        <header id="frontispiece" className="mag-front">
          <figure className="mag-cover" data-ink="dark">
            <span
              aria-hidden="true"
              className="mag-cover-bauhaus-fallback"
            />
            <span aria-hidden="true" className="mag-cover-scrim" />
            <figcaption className="mag-cover-plate">
              <h1 className="mag-cover-name">Queue</h1>
              <p className="mag-cover-issue">Issue 01 · Friday Edition</p>
            </figcaption>
          </figure>
        </header>

        <section className="mag-contents-section pb-36">
          <VStack gap={5} hAlign="center" className="text-center">
            <p className="mag-rubric">Friday Edition</p>
            <Text
              as="p"
              className="max-w-md font-serif text-[19px] leading-[1.6] text-muted-foreground"
            >
              A weekly magazine assembled every Friday from your saved articles,
              bookmarks, briefs, sources, and highlights — opening in Bauhaus
              style.
            </Text>
            {actionError ? (
              <Text as="p" className="text-[13px] text-destructive" role="alert">
                {actionError}
              </Text>
            ) : null}
            <Button
              label={busy ? "Assembling Issue 01…" : "Generate Issue 01"}
              isLoading={busy}
              onClick={() => onGenerateNewIssue(DEFAULT_MAGAZINE_STYLE_SLUG)}
              size="md"
            />
          </VStack>
        </section>
      </section>
    );
  }

  const issueNumLabel = `Issue ${formatIssueNumber(issue.issueNumber)}`;
  const isGenerating =
    issue.status === "planning" ||
    issue.status === "writing" ||
    issue.status === "illustrating";

  return (
    <section
      className="magazine-reader"
      data-mag-style={issue.artStyleSlug}
      aria-label={`Queue ${issueNumLabel}`}
    >
      {/* Full-width initial cover image */}
      <header id="frontispiece" className="mag-front">
        <figure className="mag-cover" data-ink={issue.coverInk}>
          {issue.coverUrl ? (
            /* Convex Storage signed cover artwork */
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={issue.coverUrl}
              alt={issue.coverAlt || issue.title}
              className="absolute inset-0 h-full w-full object-cover"
            />
          ) : (
            <span
              aria-hidden="true"
              className="mag-cover-bauhaus-fallback"
            />
          )}
          <span aria-hidden="true" className="mag-cover-scrim" />
          <figcaption className="mag-cover-plate">
            <h1 className="mag-cover-name">Queue</h1>
            <p className="mag-cover-issue">
              {issueNumLabel} · {issue.title}
            </p>
          </figcaption>
        </figure>
      </header>

      {/* Contents in place of Editor's Note */}
      <section
        id="contents"
        aria-label="Contents"
        className="mag-contents-section"
      >
        <VStack gap={0}>
          <p className="mag-rubric">Contents</p>
          <p className="mag-rubric-sub">
            <span>{issueNumLabel}</span>
            <span aria-hidden="true"> · </span>
            <span>{issue.dateLabel}</span>
            {!isGenerating ? (
              <>
                <span aria-hidden="true"> · </span>
                <Link
                  href={`/magazine/${issue.issueNumber}/print`}
                  className="underline decoration-border underline-offset-4 transition-colors hover:text-foreground"
                >
                  Print Edition (A5)
                </Link>
              </>
            ) : null}
          </p>

          {isGenerating ? (
            <HStack
              gap={2}
              hAlign="center"
              vAlign="center"
              className="mt-8 rounded-lg border border-border bg-card px-4 py-3 text-[13.5px] text-muted-foreground"
              role="status"
            >
              <Loader2 className="size-4 animate-spin" />
              <span>{statusCopy(issue.status, issue.artStyleName)}</span>
            </HStack>
          ) : null}

          {issue.status === "failed" && issue.error ? (
            <VStack
              gap={3}
              hAlign="center"
              className="mt-8 rounded-lg border border-border bg-card px-4 py-4 text-center"
              role="alert"
            >
              <Text as="p" className="text-[13.5px] text-destructive">
                {issue.error}
              </Text>
              <Button
                label="Try again"
                variant="ghost"
                size="sm"
                isLoading={busy}
                onClick={() => onGenerateNewIssue(issue.artStyleSlug)}
              />
            </VStack>
          ) : null}

          {issue.status === "ready" && issue.artError ? (
            <VStack
              gap={3}
              hAlign="center"
              className="mt-8 rounded-lg border border-border bg-card px-4 py-3.5 text-center"
            >
              <Text as="p" className="text-[13px] text-muted-foreground">
                {issue.artError}
              </Text>
              <Button
                label={regenBusy ? "Illustrating…" : "Regenerate artwork"}
                variant="ghost"
                size="sm"
                isLoading={regenBusy}
                onClick={() => onRegenerateArt(issue)}
              />
            </VStack>
          ) : null}

          {pieces.length > 0 ? (
            <nav aria-label="Issue contents">
              <ol className="mag-toc">
                {pieces.map((piece) => {
                  const right = tocRightLabel(piece);
                  return (
                    <li key={piece._id}>
                      <a
                        href={`#${piece.slug}`}
                        data-active={activeSlug === piece.slug}
                        data-bare={!right || undefined}
                        className="mag-toc-row"
                      >
                        <span className="mag-toc-title">
                          <span>{piece.title}</span>
                        </span>
                        {right ? (
                          <span className="mag-toc-right">
                            <span className="mag-toc-author">{right}</span>
                          </span>
                        ) : null}
                      </a>
                    </li>
                  );
                })}
              </ol>
            </nav>
          ) : null}

          {allIssues.length > 1 ? (
            <HStack
              as="nav"
              aria-label="Issues"
              hAlign="center"
              gap={4}
              className="mt-10 flex-wrap"
            >
              {allIssues.map((candidate) => {
                const isCurrent = candidate.issueNumber === issue.issueNumber;
                return (
                  <Link
                    key={candidate._id}
                    href={`/magazine/${candidate.issueNumber}`}
                    aria-current={isCurrent ? "page" : undefined}
                    className={`text-[11px] font-medium uppercase tracking-[0.14em] transition-colors ${
                      isCurrent
                        ? "border-b border-[var(--mag-accent)] pb-0.5 text-[var(--mag-accent)]"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Issue {formatIssueNumber(candidate.issueNumber)}
                  </Link>
                );
              })}
            </HStack>
          ) : null}
        </VStack>
      </section>

      {/* Continuous Scroll Edition */}
      {pieces.length > 0 ? (
        <section ref={pagesRef} className="mag-pages">
          {pieces.map((piece) => (
            <MagazinePieceView
              key={piece._id}
              piece={piece}
              highlights={highlightsByPiece.get(piece._id) ?? EMPTY_HIGHLIGHTS}
              registerRef={registerRef}
              registerBodyRef={registerBodyRef}
              onBodyClick={handleContainerClick}
              onBodyKeyDown={handleContainerKeyDown}
            />
          ))}
        </section>
      ) : null}

      {activePopover && popoverKey ? (
        <HighlightPopover
          key={popoverKey}
          state={activePopover}
          layout={activePopover.layout}
          busy={highlightBusy}
          error={highlightError}
          onCreate={async (input) => {
            const ok = await handleCreateHighlight(
              activePopover.targetKey,
              input,
            );
            if (ok) {
              window.getSelection()?.removeAllRanges();
              closePopover();
            }
          }}
          onUpdateColor={async (id, color) => {
            await handleUpdateHighlightColor(id, color);
          }}
          onDelete={async (id) => {
            const ok = await handleDeleteHighlight(id);
            if (ok) {
              closePopover();
            }
          }}
          onClose={closePopover}
        />
      ) : null}

      <ReaderSidePanel
        isOpen={panelOpen}
        onClose={() => setPanelOpen(false)}
        tabs={panelTabs}
        activeTab={panelTab}
        onTabChange={setPanelTab}
      />

      {/* Quiet Closing, Issues Shelf, & Manual Generation Control */}
      <footer className="mag-closing">
        <VStack gap={8} hAlign="center" className="mx-auto max-w-xl">
          <VStack gap={1} hAlign="center">
            <a href="#frontispiece" className="mag-wordmark">
              Queue
            </a>
            <p className="mag-rubric-sub">
              {issueNumLabel} · {issue.dateLabel}
            </p>
          </VStack>

          {allIssues.length > 0 ? (
            <HStack gap={6} hAlign="center" className="flex-wrap pt-2">
              {allIssues.map((edition) => {
                const active = edition.issueNumber === issue.issueNumber;
                return (
                  <Link
                    key={edition._id}
                    href={`/magazine/${edition.issueNumber}`}
                    className="group flex w-40 flex-col items-center text-center"
                  >
                    <span
                      className={`relative block aspect-[3/4] w-full overflow-hidden border transition-transform duration-300 group-hover:-translate-y-1 ${
                        active
                          ? "border-[var(--mag-accent)] ring-1 ring-[var(--mag-accent)]"
                          : "border-border"
                      }`}
                    >
                      {edition.coverUrl ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={edition.coverUrl}
                          alt={edition.coverAlt || edition.title}
                          loading="lazy"
                          className="absolute inset-0 h-full w-full object-cover"
                        />
                      ) : (
                        <span
                          aria-hidden="true"
                          className="mag-cover-bauhaus-fallback"
                        />
                      )}
                    </span>
                    <span className="mt-3 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                      Issue {formatIssueNumber(edition.issueNumber)}
                    </span>
                    <span className="mt-0.5 font-serif text-[17px] leading-snug text-foreground group-hover:text-[var(--mag-accent)]">
                      {edition.title}
                    </span>
                  </Link>
                );
              })}
            </HStack>
          ) : null}

          <VStack gap={3} hAlign="center" className="pt-4">
            {actionError ? (
              <Text as="p" className="text-[13px] text-destructive" role="alert">
                {actionError}
              </Text>
            ) : null}
            <HStack gap={2} hAlign="center" vAlign="center" className="flex-wrap">
              <select
                aria-label="Next issue art style"
                value={selectedStyle}
                onChange={(event) => setSelectedStyle(event.target.value)}
                className="h-9 rounded-lg border border-border bg-card px-3 text-[12.5px] text-foreground outline-none focus:border-foreground/40"
              >
                <option value="">Next style (auto-rotate)</option>
                {MAGAZINE_ART_STYLES.map((style) => (
                  <option key={style.slug} value={style.slug}>
                    {style.name}
                  </option>
                ))}
              </select>
              <Button
                label={busy ? "Assembling…" : "Assemble new issue"}
                variant="ghost"
                size="sm"
                isLoading={busy || isGenerating}
                onClick={() => onGenerateNewIssue(selectedStyle || undefined)}
              />
              {!isGenerating ? (
                <>
                  <Link
                    href={`/magazine/${issue.issueNumber}/print`}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-[12.5px] text-foreground transition-colors hover:bg-muted"
                  >
                    <BookOpenText className="size-3.5" strokeWidth={1.7} />
                    <span>Print Edition (A5)</span>
                  </Link>
                  <button
                    type="button"
                    disabled={regenBusy}
                    onClick={() => onRegenerateArt(issue)}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-[12.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`size-3.5 ${regenBusy ? "animate-spin" : ""}`}
                      strokeWidth={1.7}
                    />
                    <span>Re-illustrate</span>
                  </button>
                </>
              ) : null}
            </HStack>
          </VStack>
        </VStack>
      </footer>
    </section>
  );
}
