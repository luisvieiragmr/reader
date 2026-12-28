import { createOpenAI } from "@ai-sdk/openai";
import { generateText, Output } from "ai";
import { z } from "zod";
import {
  inferDefaultPrintRole,
  type MagazinePrintRole,
} from "./magazine-graphics";
import type { MagazineArtStyle } from "./magazine-styles";

export type MagazineCandidateKind = "saved" | "bookmark" | "brief" | "find";

export type MagazineCandidate = {
  id: string;
  kind: MagazineCandidateKind;
  title: string;
  url: string;
  author?: string;
  source?: string;
  excerpt?: string;
  wordCount?: number;
  createdAt: number;
  readProgress?: number;
  articleId?: string;
};

export type MagazineHighlightInput = {
  quote: string;
  note?: string;
  articleTitle: string;
  source?: string;
  createdAt: number;
};

export type PlannedExistingPiece = {
  candidateId: string;
  visualBrief: string;
  printRole?: Exclude<MagazinePrintRole, "marginalia">;
  printDeck?: string;
};

export type PlannedCommissionedPiece = {
  title: string;
  domain?: string;
  subject: string;
  angle: string;
  format: "deep_dive" | "debate_map" | "state_of_play" | "field_note";
  visualBrief: string;
  printDeck?: string;
  supportCandidateIds: string[];
};

export type PlannedMagazineIssue = {
  themeTitle: string;
  coverVisualBrief: string;
  coverAlt: string;
  printLetter?: { title: string; body: string };
  existingPieces: PlannedExistingPiece[];
  commissionedPieces: PlannedCommissionedPiece[];
  includeMarginalia: boolean;
  openQuestions?: string[];
};

const ORIGIN_PRIORITY: readonly MagazineCandidateKind[] = [
  "saved",
  "bookmark",
  "find",
  "brief",
];

export const DEFAULT_ARTICLE_ORIGIN_QUOTAS: Readonly<
  Record<MagazineCandidateKind, number>
> = {
  saved: 8,
  bookmark: 7,
  find: 5,
  brief: 4,
};

export const DEFAULT_PLANNER_ORIGIN_QUOTAS: Readonly<
  Record<MagazineCandidateKind, number>
> = {
  saved: 9,
  bookmark: 8,
  find: 7,
  brief: 4,
};

const MAX_BRIEFS_IN_ISSUE = 1;

const CONTRASTING_CLOSER_FORMAT: Record<
  PlannedCommissionedPiece["format"],
  PlannedCommissionedPiece["format"]
> = {
  deep_dive: "field_note",
  state_of_play: "field_note",
  debate_map: "field_note",
  field_note: "debate_map",
};

/**
 * Balances candidates across origins (saved, bookmark, find, brief) before slicing to `limit`,
 * preserving recency order within each bucket and backfilling unused quota from remaining buckets.
 */
export function balanceCandidatesByOrigin<T>(
  items: readonly T[],
  getOrigin: (item: T) => MagazineCandidateKind,
  limit: number,
  quotas: Readonly<
    Record<MagazineCandidateKind, number>
  > = DEFAULT_PLANNER_ORIGIN_QUOTAS,
): T[] {
  if (limit <= 0 || items.length === 0) {
    return [];
  }

  const buckets: Record<MagazineCandidateKind, T[]> = {
    saved: [],
    bookmark: [],
    find: [],
    brief: [],
  };
  for (const item of items) {
    buckets[getOrigin(item)].push(item);
  }

  const takenCount: Record<MagazineCandidateKind, number> = {
    saved: 0,
    bookmark: 0,
    find: 0,
    brief: 0,
  };
  const cursor: Record<MagazineCandidateKind, number> = {
    saved: 0,
    bookmark: 0,
    find: 0,
    brief: 0,
  };
  const result: T[] = [];

  // Phase 1: Interleave across origins up to each origin's reserved quota.
  let progress = true;
  while (result.length < limit && progress) {
    progress = false;
    for (const kind of ORIGIN_PRIORITY) {
      if (result.length >= limit) {
        break;
      }
      if (
        takenCount[kind] < quotas[kind] &&
        cursor[kind] < buckets[kind].length
      ) {
        result.push(buckets[kind][cursor[kind]]);
        cursor[kind] += 1;
        takenCount[kind] += 1;
        progress = true;
      }
    }
  }

  // Phase 2: Backfill remaining slots when some origins are sparse or empty.
  progress = true;
  while (result.length < limit && progress) {
    progress = false;
    for (const kind of ORIGIN_PRIORITY) {
      if (result.length >= limit) {
        break;
      }
      if (cursor[kind] < buckets[kind].length) {
        result.push(buckets[kind][cursor[kind]]);
        cursor[kind] += 1;
        progress = true;
      }
    }
  }

  return result;
}

const planSchema = z.object({
  themeTitle: z
    .string()
    .min(2)
    .max(48)
    .describe(
      "Evocative 2 to 4 word editorial title acting as a loose umbrella for this Friday issue",
    ),
  coverVisualBrief: z
    .string()
    .min(20)
    .max(500)
    .describe(
      "Concrete visual metaphor scene for the full-bleed cover artwork in the issue's art style. No text or letters.",
    ),
  coverAlt: z.string().min(10).max(200),
  printLetter: z.object({
    title: z.string().min(3).max(46).describe("A short, arresting question distinct from the cover title."),
    body: z.string().min(100).max(740).describe("Two or three short paragraphs separated by blank lines. Plain text, no heading or signature."),
  }),
  existingPieces: z
    .array(
      z.object({
        candidateId: z.string(),
        printRole: z
          .enum(["feature", "dispatch", "digital_only"])
          .describe(
            "'feature' for timeless essays/longreads worthy of full A5 print spreads, 'dispatch' for concise notes/bookmarks condensed into Print's Dispatches spread, 'digital_only' for time-sensitive news or updates.",
          ),
        printDeck: z
          .string()
          .min(16)
          .max(210)
          .describe(
            "One crisp editorial standfirst sentence summarizing the piece without mentioning the reader or Queue.",
          ),
        visualBrief: z
          .string()
          .min(20)
          .max(400)
          .describe(
            "Concrete symbolic visual scene for this piece's opening illustration, grounded in its subject. No text or letters.",
          ),
      }),
    )
    .max(5),
  commissionedPieces: z
    .array(
      z.object({
        title: z
          .string()
          .min(4)
          .max(90)
          .describe(
            "Distinctive editorial essay headline. Vary headline styles across essays rather than repeating a colon-subtitle formula.",
          ),
        domain: z
          .string()
          .min(2)
          .max(60)
          .describe(
            "Short concrete domain label (e.g. 'systems engineering', 'game design', 'web craft', 'AI tooling'). Must differ across commissioned essays.",
          ),
        subject: z
          .string()
          .min(8)
          .max(180)
          .describe(
            "Standalone concrete editorial subject phrase for deep research without referring to the reader, user, or their reading history.",
          ),
        angle: z
          .string()
          .min(15)
          .max(320)
          .describe(
            "Standalone editorial thesis or inquiry for the essay. Must not duplicate any other piece's thesis and must never refer to the reader, the user, this week's reading, or why it was chosen.",
          ),
        format: z.enum([
          "deep_dive",
          "debate_map",
          "state_of_play",
          "field_note",
        ]),
        printDeck: z
          .string()
          .min(16)
          .max(210)
          .describe(
            "One crisp editorial standfirst sentence for this commissioned essay.",
          ),
        visualBrief: z
          .string()
          .min(20)
          .max(400)
          .describe(
            "Concrete symbolic visual scene for this commissioned essay's opening illustration. No text or letters.",
          ),
        supportCandidateIds: z.array(z.string()).max(4),
      }),
    )
    .min(1)
    .max(2),
  includeMarginalia: z.boolean(),
  openQuestions: z
    .array(z.string().min(18).max(180))
    .min(2)
    .max(3)
    .describe(
      "2 to 3 sharp weekend questions sparked by the issue's pieces for the closing reflection spread.",
    ),
});

export const PLANNER_SYSTEM = `You are the editor-in-chief and art director of Queue, a calm weekly Friday reading magazine assembled for one reader from their week of saved articles, X bookmarks, research briefs, followed sources, and highlights — published both as a live Digital edition and an intimate A5 Print digest.

Design a varied, unhurried weekend edition with real intellectual range and clean dual curation:
1. Issue theme as a loose umbrella: Choose a crisp 2-to-4-word issue title that sets an evocative weekend mood or wide editorial umbrella — NOT a narrow thesis that every piece has to prove. Avoid corporate buzzwords, colons, or clichés.
2. Curate 3 to 5 strong unread or high-value items from the candidate list with genuine range across domains, topics, and registers. Explicitly pull from different corners of the reader's interests (for example, mixing software craft, systems, design, gaming, culture, or AI rather than clustering the whole issue on one subtopic).
   - Never select two pieces that make the same core argument or cover the same subtopic.
   - Prefer human-written external articles (saved, bookmark, find); include at most 1 existing brief (kind=brief) so the issue does not read in one uniform AI voice.
   - Assign each existing piece a printRole so Digital stays complete while Print stays timeless and tight:
     * "feature": enduring essays/longreads that will still hold up six months from now.
     * "dispatch": shorter high-signal bookmarks, notes, or finds that belong condensed into Print's 2-page Dispatches spread.
     * "digital_only": rapidly aging news or timely status updates better kept to Digital.
   - Order pieces for pacing and contrast across a weekend read.
3. Commission 1 to 2 original timeless weekend essays that widen the edition rather than echoing it:
   - Favor enduring formats ("deep_dive", "debate_map", "field_note") over ephemeral news so commissioned essays anchor both Digital and Print.
   - Never duplicate, rewrite, or expand on the subject or core thesis of any selected existing piece, and never cite a selected existing piece in supportCandidateIds.
   - If you commission 2 essays (opener and closer), they MUST belong to genuinely different domains with distinct core theses (never two variations of the same meta-argument in different clothes), use DIFFERENT formats (for example, pair a deep_dive opener with a shorter field_note or debate_map closer), use disjoint supportCandidateIds, and use noticeably different headline structures.
   - Write each commissioned title, domain, subject, angle, and printDeck in standalone editorial phrasing without mentioning the reader, the user, or their reading history.
4. Write a concrete, painterly or geometric visual metaphor brief for the Cover and for EVERY selected and commissioned piece so an illustrator can render them in the issue's chosen art style. Design one startling visual metaphor for the cover with a small secondary motif. Echo that motif in a different context in the lead essay. Vary scale and point of view across the remaining pieces. Avoid literal computer screens, glowing brains, neon circuits, or any text/letters inside images.
5. Set includeMarginalia to true if at least 2 highlights are provided, and write 2 to 3 sharp openQuestions sparked by this issue's ideas.
6. Write a brief editor’s letter for the inside front cover in the voice of Queue Editorial. Open with one concrete detail grounded in the supplied material. Show what connects two ideas in this issue and leave a question for the reader. Avoid invented experiences, personal data, references to browsing history, page numbers or a list of articles.`;

export function isoWeekKey(timestampMs: number): string {
  const date = new Date(timestampMs);
  const utc = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(
    ((utc.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7,
  );
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

export function formatIssueDateLabel(timestampMs: number): string {
  const date = new Date(timestampMs);
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function slugifyPieceTitle(title: string, fallback: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return slug || fallback;
}

function buildFallbackPlan({
  candidates,
  topics,
  highlights,
}: {
  candidates: MagazineCandidate[];
  topics: string[];
  highlights: MagazineHighlightInput[];
}): PlannedMagazineIssue {
  const picked: MagazineCandidate[] = [];
  const hasNonBrief = candidates.some((c) => c.kind !== "brief");
  let briefCount = 0;
  const byKindOrder: MagazineCandidateKind[] = [
    "saved",
    "bookmark",
    "find",
    "brief",
  ];
  for (const kind of byKindOrder) {
    if (kind === "brief" && hasNonBrief && briefCount >= MAX_BRIEFS_IN_ISSUE) {
      continue;
    }
    const match = candidates.find(
      (c) => c.kind === kind && !picked.some((p) => p.id === c.id),
    );
    if (match && picked.length < 4) {
      picked.push(match);
      if (match.kind === "brief") {
        briefCount += 1;
      }
    }
  }
  for (const candidate of candidates) {
    if (picked.length >= 4) {
      break;
    }
    if (
      candidate.kind === "brief" &&
      hasNonBrief &&
      briefCount >= MAX_BRIEFS_IN_ISSUE
    ) {
      continue;
    }
    if (!picked.some((p) => p.id === candidate.id)) {
      picked.push(candidate);
      if (candidate.kind === "brief") {
        briefCount += 1;
      }
    }
  }

  const pickedIds = new Set(picked.map((item) => item.id));
  const remainingSupport = candidates
    .filter((c) => !pickedIds.has(c.id))
    .slice(0, 3)
    .map((item) => item.id);

  const primaryTopic =
    topics[0] || picked[0]?.title || "craft, tools, and attention";
  const commissionedTitle =
    topics.length > 0
      ? `The Architecture of ${topics[0]}`
      : "Notes on Slow Instruments";

  return {
    themeTitle: "Form & Attention",
    coverVisualBrief:
      "A balanced architectural arrangement of a large vermilion circle intersecting a cobalt right triangle and a slender vertical ochre column anchored on dark geometric planes.",
    coverAlt:
      "Bauhaus geometric print composition of intersecting primary forms on warm archival paper.",
    existingPieces: picked.map((item) => {
      const inferred = inferDefaultPrintRole({
        kind: item.kind,
        wordCount: item.wordCount ?? 600,
      });
      return {
        candidateId: item.id,
        printRole: inferred === "marginalia" ? "dispatch" : inferred,
        ...(item.excerpt ? { printDeck: item.excerpt.slice(0, 180) } : {}),
        visualBrief: `Minimalist geometric visual metaphor evoking "${item.title}" using balanced architectural forms, arcs, and primary color planes.`,
      };
    }),
    commissionedPieces: [
      {
        title: commissionedTitle,
        domain: topics[0] || "editorial craft",
        subject: primaryTopic,
        angle: `An unhurried weekend synthesis exploring what is genuinely shifting in ${primaryTopic}, grounded in primary reporting and distinct perspectives.`,
        format: "deep_dive",
        printDeck: `A slower inquiry into the underlying mechanisms and tensions shaping ${primaryTopic}.`,
        visualBrief: `Abstract geometric construction inspired by "${commissionedTitle}", combining poised circular arcs, diagonal axes, and balanced negative space.`,
        supportCandidateIds: remainingSupport,
      },
    ],
    includeMarginalia: highlights.length >= 2,
    openQuestions: [
      `What foundational assumption about ${primaryTopic} is most likely to look outdated five years from now?`,
      "Which essay in this edition shifted how you frame a problem you care about?",
    ],
  };
}

/**
 * Enforces deterministic variety and anti-overlap guardrails on a planned issue:
 * - Drops unknown/duplicate candidate IDs
 * - Caps curated existing briefs to 1 when human-written candidates exist
 * - Strips already-selected existing pieces from commissioned supportCandidateIds
 * - Keeps supportCandidateIds disjoint across commissioned essays
 * - Ensures two commissioned essays never share the same format
 */
export function normalizePlannedIssue(
  planned: PlannedMagazineIssue,
  candidates: readonly MagazineCandidate[],
): PlannedMagazineIssue {
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const hasNonBriefCandidates = candidates.some((c) => c.kind !== "brief");
  const seenExisting = new Set<string>();
  let briefCount = 0;

  const existingPieces: PlannedExistingPiece[] = [];
  for (const piece of planned.existingPieces) {
    const candidate = byId.get(piece.candidateId);
    if (!candidate || seenExisting.has(piece.candidateId)) {
      continue;
    }
    if (
      candidate.kind === "brief" &&
      hasNonBriefCandidates &&
      briefCount >= MAX_BRIEFS_IN_ISSUE
    ) {
      continue;
    }
    seenExisting.add(piece.candidateId);
    if (candidate.kind === "brief") {
      briefCount += 1;
    }
    existingPieces.push({
      candidateId: piece.candidateId,
      ...(piece.printRole ? { printRole: piece.printRole } : {}),
      ...(piece.printDeck?.trim() ? { printDeck: piece.printDeck.trim() } : {}),
      visualBrief: piece.visualBrief.trim(),
    });
  }

  const usedSupportIds = new Set<string>();
  const commissionedPieces: PlannedCommissionedPiece[] = [];

  for (const [idx, piece] of planned.commissionedPieces.entries()) {
    const supportCandidateIds = piece.supportCandidateIds.filter((id) => {
      if (!byId.has(id) || seenExisting.has(id) || usedSupportIds.has(id)) {
        return false;
      }
      usedSupportIds.add(id);
      return true;
    });

    let format = piece.format;
    if (idx > 0 && commissionedPieces[0] && format === commissionedPieces[0].format) {
      format = CONTRASTING_CLOSER_FORMAT[commissionedPieces[0].format];
    }

    commissionedPieces.push({
      title: piece.title.trim(),
      ...(piece.domain?.trim() ? { domain: piece.domain.trim() } : {}),
      subject: piece.subject.trim(),
      angle: piece.angle.trim(),
      format,
      ...(piece.printDeck?.trim() ? { printDeck: piece.printDeck.trim() } : {}),
      visualBrief: piece.visualBrief.trim(),
      supportCandidateIds,
    });
  }

  const openQuestions = planned.openQuestions
    ?.map((q) => q.trim())
    .filter((q) => q.length > 0)
    .slice(0, 3);

  return {
    themeTitle: planned.themeTitle.trim(),
    coverVisualBrief: planned.coverVisualBrief.trim(),
    coverAlt: planned.coverAlt.trim(),
    ...(planned.printLetter?.title.trim() && planned.printLetter.body.trim()
      ? { printLetter: { title: planned.printLetter.title.trim(), body: planned.printLetter.body.trim() } }
      : {}),
    existingPieces,
    commissionedPieces,
    includeMarginalia: planned.includeMarginalia,
    ...(openQuestions && openQuestions.length > 0 ? { openQuestions } : {}),
  };
}

export async function planMagazineIssue({
  apiKey,
  issueNumber,
  style,
  candidates,
  highlights,
  topics,
  learnedTopics,
  recentIssueTitles,
  recentPieceTitles = [],
}: {
  apiKey: string;
  issueNumber: number;
  style: MagazineArtStyle;
  candidates: MagazineCandidate[];
  highlights: MagazineHighlightInput[];
  topics: string[];
  learnedTopics: string[];
  recentIssueTitles: string[];
  recentPieceTitles?: string[];
}): Promise<PlannedMagazineIssue> {
  const allTopics = Array.from(new Set([...topics, ...learnedTopics])).slice(
    0,
    14,
  );
  const balancedCandidates = balanceCandidatesByOrigin(
    candidates,
    (item) => item.kind,
    28,
    DEFAULT_PLANNER_ORIGIN_QUOTAS,
  );

  if (
    balancedCandidates.length === 0 &&
    allTopics.length === 0 &&
    highlights.length === 0
  ) {
    return buildFallbackPlan({
      candidates: balancedCandidates,
      topics: allTopics,
      highlights,
    });
  }

  const candidateLines = balancedCandidates.map((item) => {
    const meta = [
      `id=${item.id}`,
      `kind=${item.kind}`,
      item.source ? `source=${item.source}` : null,
      typeof item.readProgress === "number"
        ? `progress=${Math.round(item.readProgress)}%`
        : "progress=0%",
    ]
      .filter(Boolean)
      .join(" | ");
    const excerpt = item.excerpt ? `\n  excerpt: ${item.excerpt.slice(0, 180)}` : "";
    return `- [${meta}] ${item.title}${excerpt}`;
  });

  const highlightLines = highlights.slice(0, 10).map((item) => {
    const note = item.note ? ` (note: ${item.note.slice(0, 120)})` : "";
    return `- "${item.quote.slice(0, 200)}" — ${item.articleTitle}${note}`;
  });

  const prompt = [
    `Planning Issue ${String(issueNumber).padStart(2, "0")}.`,
    `Chosen Art Direction: ${style.name}`,
    style.styleBible,
    recentIssueTitles.length > 0
      ? `Previous issue titles (do not repeat): ${recentIssueTitles.join(", ")}`
      : "",
    recentPieceTitles.length > 0
      ? `Previously published magazine pieces (do not repeat these subjects or angles): ${recentPieceTitles.slice(0, 18).join("; ")}`
      : "",
    allTopics.length > 0
      ? `Reader's followed and learned topics (draw across multiple distinct areas rather than clustering on one): ${allTopics.join(", ")}`
      : "",
    candidateLines.length > 0
      ? `Candidates (balanced across saved articles, bookmarks, finds, and briefs):\n${candidateLines.join("\n")}`
      : "No saved/found candidates yet — lean on commissioned weekend essays around the reader's topics.",
    highlightLines.length > 0
      ? `Highlights from the past week:\n${highlightLines.join("\n")}`
      : "No highlights this week.",
  ]
    .filter(Boolean)
    .join("\n\n");

  try {
    const openai = createOpenAI({ apiKey });
    const result = await generateText({
      model: openai("gpt-5.4-mini"),
      system: PLANNER_SYSTEM,
      prompt,
      output: Output.object({ schema: planSchema }),
    });
    const normalized = normalizePlannedIssue(result.output, balancedCandidates);

    return {
      ...normalized,
      commissionedPieces:
        normalized.commissionedPieces.length > 0
          ? normalized.commissionedPieces
          : buildFallbackPlan({
              candidates: balancedCandidates,
              topics: allTopics,
              highlights,
            }).commissionedPieces,
      includeMarginalia: normalized.includeMarginalia && highlights.length >= 2,
    };
  } catch (error) {
    console.error("Magazine planner fallback triggered:", error);
    return buildFallbackPlan({
      candidates: balancedCandidates,
      topics: allTopics,
      highlights,
    });
  }
}
