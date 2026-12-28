import {
  inferDefaultPrintRole,
  type EditorialGraphic,
  type MagazinePrintRole,
} from "./magazine-graphics";

export type PrintBinding = "saddle_stitch" | "perfect_bound";

export const PRINT_LAYOUTS = ["auto", "spread", "portrait", "type"] as const;
export type PrintLayout = (typeof PRINT_LAYOUTS)[number];
export type PrintArtDirection = {
  leadId?: string;
  layouts?: Readonly<Record<string, PrintLayout>>;
};

export type PrintCitation = {
  index: number;
  label: string;
  host: string;
  url: string;
};

export type PrintPieceInput = {
  _id: string;
  position: number;
  slug: string;
  kind: "commissioned" | "saved" | "bookmark" | "brief" | "find" | "marginalia";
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

export type CuratedPrintEdition<T extends PrintPieceInput = PrintPieceInput> = {
  features: T[];
  dispatches: T[];
  marginalia: T | null;
  digitalOnly: T[];
};

export const A5_TRIM_MM = { width: 148, height: 210 } as const;
export const PRINT_BLEED_MM = 3 as const;
export const A5_BLEED_MM = {
  width: A5_TRIM_MM.width + PRINT_BLEED_MM * 2,
  height: A5_TRIM_MM.height + PRINT_BLEED_MM * 2,
} as const;

export const LULU_SADDLE_STITCH_MAX_PAGES = 48;
export const PERFECT_BOUND_MIN_PAGES = 32;
// 90gsm uncoated archival book stock (~0.115 mm per leaf = 0.0575 mm per page) + cover stock allowance.
const PAGE_CALIPER_MM = 0.0575;
const COVER_CALIPER_MM = 0.5;

export type PrintImposition = {
  binding: PrintBinding;
  recommendedBinding: PrintBinding;
  rawInteriorPages: number;
  notesPagesAdded: number;
  totalInteriorPages: number;
  totalBookPages: number;
  spineWidthMm: number;
  trimMm: { width: number; height: number };
  pageWithBleedMm: { width: number; height: number };
  coverWrapMm: { width: number; height: number };
  warnings: string[];
};

function safeUrlHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "");
  } catch {
    return rawUrl.slice(0, 42);
  }
}

function normalizeHttpUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim().replace(/[).,;:]+$/, "");
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Transforms markdown body prose for print:
 * - Converts inline markdown links `[Label](https://...)` into plain prose + clean superscript markers (`[^1]`).
 * - Strips any trailing `## Sources` raw link section and folds those links into the numbered endnotes.
 * - Deduplicates repeated URLs so each unique source gets a single citation number.
 */
export function extractPrintCitations(markdown: string): {
  bodyMarkdown: string;
  citations: PrintCitation[];
} {
  const citations: PrintCitation[] = [];
  const indexByUrl = new Map<string, number>();

  const registerCitation = (
    rawUrl: string,
    rawLabel?: string,
  ): number | null => {
    const url = normalizeHttpUrl(rawUrl);
    if (!url) {
      return null;
    }
    const existing = indexByUrl.get(url);
    if (existing !== undefined) {
      return existing;
    }
    const index = citations.length + 1;
    const host = safeUrlHost(url);
    const cleanedLabel = (rawLabel ?? "").replace(/\s+/g, " ").trim();
    const label =
      cleanedLabel && !/^https?:\/\//i.test(cleanedLabel) ? cleanedLabel : host;
    citations.push({ index, label, host, url });
    indexByUrl.set(url, index);
    return index;
  };

  // Separate an optional trailing `## Sources` section from main prose so links don't print twice.
  const sourcesSplit = markdown.match(/\n#{2,3}\s+Sources\s*\n([\s\S]*)$/i);
  const mainPart = sourcesSplit
    ? markdown.slice(0, sourcesSplit.index).trimEnd()
    : markdown;
  const trailingSources = sourcesSplit ? sourcesSplit[1] : "";

  // Replace inline markdown links (excluding images `![alt](url)`).
  const bodyWithoutInlineUrls = mainPart.replace(
    /(?<!!)\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    (_match, label: string, url: string) => {
      const idx = registerCitation(url, label);
      if (idx === null) {
        return label;
      }
      return `${label}[^${idx}]`;
    },
  );

  // Also replace HTML `<a href="https://...">Label</a>` if any raw HTML remained.
  const bodyClean = bodyWithoutInlineUrls.replace(
    /<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
    (_match, url: string, inner: string) => {
      const text = inner.replace(/<[^>]+>/g, "").trim();
      const idx = registerCitation(url, text);
      if (idx === null) {
        return text;
      }
      return `${text || safeUrlHost(url)}[^${idx}]`;
    },
  );

  // Absorb trailing Sources markdown links into the endnote list if not already registered.
  if (trailingSources) {
    const mdLinkPattern = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
    for (const match of trailingSources.matchAll(mdLinkPattern)) {
      registerCitation(match[2], match[1]);
    }
  }

  return {
    bodyMarkdown: bodyClean.trim(),
    citations,
  };
}

/**
 * Splits an issue's shared pieces into the Print Edition's curation buckets,
 * honoring explicit per-piece overrides from the Print Studio UI.
 */
export function curatePrintPieces<T extends PrintPieceInput>(
  pieces: readonly T[],
  roleOverrides?: Readonly<Record<string, MagazinePrintRole>>,
  leadId?: string,
): CuratedPrintEdition<T> {
  const features: T[] = [];
  const dispatches: T[] = [];
  const digitalOnly: T[] = [];
  let marginalia: T | null = null;

  const sorted = [...pieces].sort((a, b) => a.position - b.position);
  for (const piece of sorted) {
    if (piece.kind === "marginalia") {
      marginalia = piece;
      continue;
    }
    const role =
      roleOverrides?.[piece._id] ??
      roleOverrides?.[piece.slug] ??
      inferDefaultPrintRole(piece);
    if (role === "feature") {
      features.push(piece);
    } else if (role === "dispatch") {
      dispatches.push(piece);
    } else {
      digitalOnly.push(piece);
    }
  }

  const lead = features.findIndex((piece) => piece._id === leadId);
  if (lead > 0) features.unshift(...features.splice(lead, 1));
  return { features, dispatches, marginalia, digitalOnly };
}

/**
 * Computes press imposition, multiple-of-4 padding (filled with Weekend Notes pages),
 * and full-wrap cover geometry for A5 (148mm × 210mm) with 3mm European/UK bleed.
 */
export function calculatePrintImposition({
  rawInteriorPages,
  binding,
  bleedMm = PRINT_BLEED_MM,
}: {
  rawInteriorPages: number;
  binding: PrintBinding;
  bleedMm?: number;
}): PrintImposition {
  const safeRaw = Math.max(0, Math.ceil(rawInteriorPages));
  const totalInteriorPages = Math.max(4, Math.ceil(safeRaw / 4) * 4);
  const notesPagesAdded = totalInteriorPages - safeRaw;

  // Saddle-stitch counts cover (4 pages: front, inside front, inside back, back) inside the booklet signature.
  const totalBookPages =
    binding === "saddle_stitch" ? totalInteriorPages + 4 : totalInteriorPages;

  const recommendedBinding: PrintBinding =
    totalBookPages > LULU_SADDLE_STITCH_MAX_PAGES
      ? "perfect_bound"
      : "saddle_stitch";

  const spineWidthMm =
    binding === "perfect_bound"
      ? Number(
          Math.max(
            3.2,
            totalInteriorPages * PAGE_CALIPER_MM + COVER_CALIPER_MM,
          ).toFixed(2),
        )
      : 0;

  const pageWithBleedMm = {
    width: A5_TRIM_MM.width + bleedMm * 2,
    height: A5_TRIM_MM.height + bleedMm * 2,
  };

  const coverWrapMm = {
    width: Number(
      (A5_TRIM_MM.width * 2 + spineWidthMm + bleedMm * 2).toFixed(2),
    ),
    height: Number((A5_TRIM_MM.height + bleedMm * 2).toFixed(2)),
  };

  const warnings: string[] = [];
  if (
    binding === "saddle_stitch" &&
    totalBookPages > LULU_SADDLE_STITCH_MAX_PAGES
  ) {
    warnings.push(
      `At ${totalBookPages} pages, this exceeds Lulu's ${LULU_SADDLE_STITCH_MAX_PAGES}-page saddle-stitch cap. Switch to Perfect Bound or move a piece to Dispatches / Digital only (Mixam UK/EU supports saddle-stitch up to 64+ pages).`,
    );
  }
  if (
    binding === "perfect_bound" &&
    totalInteriorPages < PERFECT_BOUND_MIN_PAGES
  ) {
    warnings.push(
      `Perfect-bound spine printing typically requires at least ${PERFECT_BOUND_MIN_PAGES} interior pages (currently ${totalInteriorPages}). Switch to Saddle Stitch or promote another feature.`,
    );
  }

  return {
    binding,
    recommendedBinding,
    rawInteriorPages: safeRaw,
    notesPagesAdded,
    totalInteriorPages,
    totalBookPages,
    spineWidthMm,
    trimMm: { ...A5_TRIM_MM },
    pageWithBleedMm,
    coverWrapMm,
    warnings,
  };
}

export function estimateReadingMinutes(wordCount: number): number {
  return Math.max(1, Math.round(wordCount / 230));
}
