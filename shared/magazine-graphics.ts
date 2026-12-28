import { createOpenAI } from "@ai-sdk/openai";
import { generateText, Output } from "ai";
import { z } from "zod";

export type MagazinePrintRole =
  | "feature"
  | "dispatch"
  | "marginalia"
  | "digital_only";

export type ComparisonGraphic = {
  kind: "comparison";
  title: string;
  caption?: string;
  leftLabel: string;
  rightLabel: string;
  rows: Array<{
    dimension: string;
    left: string;
    right: string;
  }>;
};

export type TimelineGraphic = {
  kind: "timeline";
  title: string;
  caption?: string;
  events: Array<{
    marker: string;
    label: string;
    detail: string;
  }>;
};

export type MetricsGraphic = {
  kind: "metrics";
  title: string;
  caption?: string;
  items: Array<{
    value: string;
    label: string;
    context?: string;
  }>;
};

export type FrameworkGraphic = {
  kind: "framework";
  title: string;
  caption?: string;
  nodes: Array<{
    label: string;
    detail: string;
  }>;
};

export type FlowGraphic = {
  kind: "flow";
  title: string;
  caption?: string;
  steps: Array<{
    stage: string;
    detail: string;
    arrowLabel?: string;
  }>;
};

export type EditorialGraphic =
  | ComparisonGraphic
  | TimelineGraphic
  | MetricsGraphic
  | FrameworkGraphic
  | FlowGraphic;

export type PrintEnrichmentPieceInput = {
  slug: string;
  kind:
    | "commissioned"
    | "saved"
    | "bookmark"
    | "brief"
    | "find"
    | "marginalia";
  title: string;
  sourceLabel?: string;
  bodyHtml: string;
  wordCount: number;
  printRole?: MagazinePrintRole;
  printDeck?: string;
  pullQuote?: string;
  graphic?: EditorialGraphic;
};

export type PrintEnrichedPiece = {
  slug: string;
  printRole: MagazinePrintRole;
  printDeck?: string;
  pullQuote?: string;
  graphic?: EditorialGraphic;
};

export type IssuePrintEnrichment = {
  pieces: PrintEnrichedPiece[];
  openQuestions: string[];
};

export const editorialGraphicSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("comparison"),
    title: z.string().min(4).max(80),
    caption: z.string().max(160).optional(),
    leftLabel: z.string().min(2).max(36),
    rightLabel: z.string().min(2).max(36),
    rows: z
      .array(
        z.object({
          dimension: z.string().min(2).max(36),
          left: z.string().min(3).max(95),
          right: z.string().min(3).max(95),
        }),
      )
      .min(2)
      .max(4),
  }),
  z.object({
    kind: z.literal("timeline"),
    title: z.string().min(4).max(80),
    caption: z.string().max(160).optional(),
    events: z
      .array(
        z.object({
          marker: z.string().min(1).max(20),
          label: z.string().min(2).max(48),
          detail: z.string().min(4).max(110),
        }),
      )
      .min(3)
      .max(5),
  }),
  z.object({
    kind: z.literal("metrics"),
    title: z.string().min(4).max(80),
    caption: z.string().max(160).optional(),
    items: z
      .array(
        z.object({
          value: z.string().min(1).max(22),
          label: z.string().min(2).max(48),
          context: z.string().max(90).optional(),
        }),
      )
      .min(2)
      .max(4),
  }),
  z.object({
    kind: z.literal("framework"),
    title: z.string().min(4).max(80),
    caption: z.string().max(160).optional(),
    nodes: z
      .array(
        z.object({
          label: z.string().min(2).max(40),
          detail: z.string().min(4).max(110),
        }),
      )
      .min(3)
      .max(4),
  }),
  z.object({
    kind: z.literal("flow"),
    title: z.string().min(4).max(80),
    caption: z.string().max(160).optional(),
    steps: z
      .array(
        z.object({
          stage: z.string().min(2).max(42),
          detail: z.string().min(4).max(120),
          arrowLabel: z.string().max(32).optional(),
        }),
      )
      .min(3)
      .max(5),
  }),
]);

const enrichmentSchema = z.object({
  pieces: z.array(
    z.object({
      slug: z.string(),
      printRole: z.enum(["feature", "dispatch", "digital_only"]),
      printDeck: z
        .string()
        .min(18)
        .max(210)
        .describe(
          "One crisp editorial standfirst sentence (14-28 words) summarizing the piece's central idea without mentioning the reader or Queue.",
        ),
      pullQuote: z
        .string()
        .min(35)
        .max(220)
        .describe(
          "One memorable verbatim sentence lifted directly from the piece's own body text.",
        ),
      graphic: editorialGraphicSchema
        .nullable()
        .describe(
          "Optional grounded vector editorial graphic strictly derived from real facts, eras, figures, or opposing positions in the piece. Set null when a piece does not naturally support a crisp visual diagram.",
        ),
    }),
  ),
  openQuestions: z
    .array(z.string().min(18).max(180))
    .min(2)
    .max(3)
    .describe(
      "2 to 3 sharp, lingering weekend questions drawn from the issue's essays for the print edition's closing reflection page.",
    ),
});

const ENRICHMENT_SYSTEM = `You are the print editor and information designer for Queue, an intimate A5 literary & ideas digest printed on warm archival paper.

You receive the finished pieces of one Queue issue. Your job is to prepare the issue's dual-curation print cut AND design crisp, truthful vector editorial graphics that appear in both Digital and Print:

1. Print curation ("printRole"):
   - "feature": Timeless, substantive essays and longreads that will still feel worth reading six months from now. All commissioned essays MUST be "feature". Aim for 3 to 5 total features across the issue.
   - "dispatch": Shorter saved pieces, X bookmarks, or focused finds (< ~700 words or link-oriented) that work better condensed into a crisp 2-page "Dispatches" spread in Print (while staying full in Digital).
   - "digital_only": Ephemeral news recaps, rapid release-note roundups, or heavily time-bound status updates that belong in Digital only.
2. Standfirst ("printDeck"): One sharp, unhurried magazine standfirst sentence for every piece (used under feature headlines and as the condensed summary in Print's Dispatches spread).
3. Pull quote ("pullQuote"): Lift ONE genuinely resonant verbatim sentence directly from the piece's body (no brackets, no URLs, no markdown syntax).
4. Editorial graphics ("graphic"):
   - Produce high-craft vector graphics for 2 to 4 feature pieces (do not force a graphic onto every piece; set null when prose alone is better).
   - Choose the format that genuinely illuminates the piece:
     - "comparison": opposing camps, trade-offs, or before/after paradigms (ideal for debate maps).
     - "timeline": real historical/evolutionary shifts with concrete years or phases explicitly present in the piece.
     - "metrics": 2 to 4 concrete numbers/statistics explicitly stated in the piece — NEVER invent or estimate numbers not in the text.
     - "framework": 3 to 4 structured pillars, mechanisms, or forces explained in the piece.
     - "flow": 3 to 5 sequential stages showing how a causal mechanism, pipeline, or feedback loop operates in the piece.
   - Keep labels ultra-concise so they typeset cleanly inside an A5 digest page (148mm wide).
5. Closing questions ("openQuestions"): Write 3 thoughtful, concrete questions sparked by the issue's essays for a reader to sit with over coffee on the closing Notes spread.`;

function stripToPlainText(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_`~>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length >= 30);
}

export function inferDefaultPrintRole(piece: {
  kind: PrintEnrichmentPieceInput["kind"];
  wordCount: number;
  printRole?: MagazinePrintRole;
}): MagazinePrintRole {
  if (piece.kind === "marginalia") {
    return "marginalia";
  }
  if (piece.printRole) {
    return piece.printRole;
  }
  if (piece.kind === "commissioned") {
    return "feature";
  }
  if (piece.kind === "bookmark") {
    return piece.wordCount >= 850 ? "feature" : "dispatch";
  }
  if (piece.kind === "find") {
    return piece.wordCount >= 700 ? "feature" : "dispatch";
  }
  if (piece.kind === "brief") {
    return piece.wordCount >= 650 ? "feature" : "digital_only";
  }
  // Saved articles default to feature unless very brief.
  return piece.wordCount >= 450 ? "feature" : "dispatch";
}

export function extractFallbackDeck(bodyHtml: string, title: string): string {
  const plain = stripToPlainText(bodyHtml);
  const sentences = splitSentences(plain);
  const candidate = sentences.find(
    (s) => s.length >= 40 && s.length <= 200 && !s.toLowerCase().startsWith("open the original"),
  );
  if (candidate) {
    return candidate;
  }
  if (plain.length > 0) {
    return plain.length > 180 ? `${plain.slice(0, 177).trimEnd()}…` : plain;
  }
  return `Notes and reporting gathered around ${title}.`;
}

export function extractFallbackPullQuote(bodyHtml: string): string | undefined {
  const plain = stripToPlainText(bodyHtml);
  const sentences = splitSentences(plain);
  if (sentences.length < 3) {
    return undefined;
  }
  // Prefer a resonant sentence from the middle of the piece rather than the opening line.
  const midStart = Math.floor(sentences.length * 0.25);
  const midEnd = Math.max(midStart + 1, Math.floor(sentences.length * 0.8));
  const pool = sentences.slice(midStart, midEnd);
  const best = pool.find(
    (s) =>
      s.length >= 60 &&
      s.length <= 185 &&
      !s.includes("http") &&
      !s.includes("www."),
  );
  return best;
}

export function buildFallbackPrintEnrichment(
  pieces: readonly PrintEnrichmentPieceInput[],
): IssuePrintEnrichment {
  const enriched: PrintEnrichedPiece[] = pieces.map((piece) => {
    const printRole = inferDefaultPrintRole(piece);
    if (piece.kind === "marginalia") {
      return { slug: piece.slug, printRole: "marginalia" };
    }
    return {
      slug: piece.slug,
      printRole,
      printDeck: piece.printDeck || extractFallbackDeck(piece.bodyHtml, piece.title),
      pullQuote: piece.pullQuote || extractFallbackPullQuote(piece.bodyHtml),
      ...(piece.graphic ? { graphic: piece.graphic } : {}),
    };
  });

  const featureTitles = pieces
    .filter((p) => p.kind !== "marginalia")
    .slice(0, 3)
    .map((p) => p.title);

  const openQuestions = [
    featureTitles[0]
      ? `What assumption inside “${featureTitles[0]}” would change if the timeline doubled or halved?`
      : "Which argument in this issue changed your mind — and which one still feels unresolved?",
    featureTitles[1]
      ? `Where do the ideas in “${featureTitles[1]}” collide with how you actually work day to day?`
      : "What single detail from this week's reading is worth revisiting a month from now?",
    "Which thread from this issue deserves a slower follow-up before next weekend?",
  ];

  return { pieces: enriched, openQuestions };
}

export async function enrichIssueForPrint({
  apiKey,
  issueTitle,
  pieces,
}: {
  apiKey?: string;
  issueTitle: string;
  pieces: readonly PrintEnrichmentPieceInput[];
}): Promise<IssuePrintEnrichment> {
  const fallback = buildFallbackPrintEnrichment(pieces);
  const nonMarginalia = pieces.filter((p) => p.kind !== "marginalia");
  if (!apiKey || nonMarginalia.length === 0) {
    return fallback;
  }

  const pieceBlocks = nonMarginalia.map((piece) => {
    const excerpt = stripToPlainText(piece.bodyHtml).slice(0, 2600);
    const meta = [
      `slug=${piece.slug}`,
      `kind=${piece.kind}`,
      `words=${piece.wordCount}`,
      piece.sourceLabel ? `source=${piece.sourceLabel}` : null,
      piece.printRole ? `plannedRole=${piece.printRole}` : null,
    ]
      .filter(Boolean)
      .join(" | ");
    return `### [${meta}] ${piece.title}\n${excerpt}`;
  });

  const prompt = [
    `Issue Title: ${issueTitle}`,
    "",
    "Finished pieces to enrich for Queue's shared visual layer and A5 Print Edition:",
    "",
    pieceBlocks.join("\n\n---\n\n"),
  ].join("\n");

  try {
    const openai = createOpenAI({ apiKey });
    const result = await generateText({
      model: openai("gpt-5.4-mini"),
      system: ENRICHMENT_SYSTEM,
      prompt,
      output: Output.object({ schema: enrichmentSchema }),
    });

    const bySlug = new Map(
      result.output.pieces.map((item) => [item.slug, item]),
    );

    const mergedPieces: PrintEnrichedPiece[] = pieces.map((piece, idx) => {
      if (piece.kind === "marginalia") {
        return { slug: piece.slug, printRole: "marginalia" };
      }
      const generated = bySlug.get(piece.slug);
      const fb = fallback.pieces[idx];
      if (!generated) {
        return fb;
      }
      // Commissioned essays always anchor the Print Edition as features.
      const printRole: MagazinePrintRole =
        piece.kind === "commissioned" ? "feature" : generated.printRole;
      return {
        slug: piece.slug,
        printRole,
        printDeck: generated.printDeck.trim() || fb.printDeck,
        pullQuote: generated.pullQuote.trim() || fb.pullQuote,
        ...(generated.graphic ? { graphic: generated.graphic } : {}),
      };
    });

    // Guarantee at least one print feature exists so print never renders empty.
    const hasFeature = mergedPieces.some((p) => p.printRole === "feature");
    if (!hasFeature) {
      const firstEditorial = mergedPieces.find(
        (p) => p.printRole !== "marginalia",
      );
      if (firstEditorial) {
        firstEditorial.printRole = "feature";
      }
    }

    return {
      pieces: mergedPieces,
      openQuestions:
        result.output.openQuestions.length > 0
          ? result.output.openQuestions.map((q) => q.trim()).filter(Boolean)
          : fallback.openQuestions,
    };
  } catch (error) {
    console.warn("Magazine print enrichment fallback triggered:", error);
    return fallback;
  }
}
