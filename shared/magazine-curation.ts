import { createOpenAI } from "@ai-sdk/openai";
import { generateText, Output } from "ai";
import { z } from "zod";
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
};

export type PlannedCommissionedPiece = {
  title: string;
  subject: string;
  angle: string;
  format: "deep_dive" | "debate_map" | "state_of_play" | "field_note";
  visualBrief: string;
  supportCandidateIds: string[];
};

export type PlannedMagazineIssue = {
  themeTitle: string;
  coverVisualBrief: string;
  coverAlt: string;
  existingPieces: PlannedExistingPiece[];
  commissionedPieces: PlannedCommissionedPiece[];
  includeMarginalia: boolean;
};

const planSchema = z.object({
  themeTitle: z
    .string()
    .min(2)
    .max(48)
    .describe("Evocative 2 to 4 word editorial title for this Friday issue"),
  coverVisualBrief: z
    .string()
    .min(20)
    .max(500)
    .describe(
      "Concrete visual metaphor scene for the full-bleed cover artwork in the issue's art style. No text or letters.",
    ),
  coverAlt: z.string().min(10).max(200),
  existingPieces: z
    .array(
      z.object({
        candidateId: z.string(),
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
        title: z.string().min(4).max(90),
        subject: z.string().min(8).max(180),
        angle: z.string().min(15).max(320),
        format: z.enum([
          "deep_dive",
          "debate_map",
          "state_of_play",
          "field_note",
        ]),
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
});

const PLANNER_SYSTEM = `You are the editor-in-chief and art director of Queue, a calm weekly Friday reading magazine assembled for one reader from their week of saved articles, X bookmarks, research briefs, followed sources, and highlights.

Design one cohesive, unhurried weekend edition:
1. Choose a crisp 2-to-4-word issue theme title that captures the quiet underlying thread of the reader's week. Avoid corporate buzzwords, colons, or clichés.
2. Curate 3 to 5 of the strongest unread or high-value items from the candidate list, aiming for variety across saved articles, bookmarks, briefs, and followed sources when available. Order them for weekend reading flow.
3. Commission 1 to 2 original weekend essays purposefully written for this issue based on what the reader engaged with, highlighted, or follows. Pick distinct, intellectually rewarding subjects (not duplicates of any selected existing article).
4. Write a concrete, painterly or geometric visual metaphor brief for the Cover and for EVERY selected and commissioned piece so an illustrator can render them in the issue's chosen art style. Avoid literal computer screens, glowing brains, neon circuits, or any text/letters inside images.
5. Set includeMarginalia to true if at least 2 highlights are provided.`;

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
  const byKindOrder: MagazineCandidateKind[] = [
    "saved",
    "bookmark",
    "brief",
    "find",
  ];
  for (const kind of byKindOrder) {
    const match = candidates.find(
      (c) => c.kind === kind && !picked.some((p) => p.id === c.id),
    );
    if (match && picked.length < 4) {
      picked.push(match);
    }
  }
  for (const candidate of candidates) {
    if (picked.length >= 4) {
      break;
    }
    if (!picked.some((p) => p.id === candidate.id)) {
      picked.push(candidate);
    }
  }

  const primaryTopic = topics[0] || picked[0]?.title || "craft, tools, and attention";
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
    existingPieces: picked.map((item) => ({
      candidateId: item.id,
      visualBrief: `Minimalist geometric visual metaphor evoking "${item.title}" using balanced architectural forms, arcs, and primary color planes.`,
    })),
    commissionedPieces: [
      {
        title: commissionedTitle,
        subject: primaryTopic,
        angle: `An unhurried weekend synthesis exploring what is genuinely shifting in ${primaryTopic}, grounded in primary reporting and distinct perspectives.`,
        format: "deep_dive",
        visualBrief: `Abstract geometric construction inspired by "${commissionedTitle}", combining poised circular arcs, diagonal axes, and balanced negative space.`,
        supportCandidateIds: picked.slice(0, 3).map((item) => item.id),
      },
    ],
    includeMarginalia: highlights.length >= 2,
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
}: {
  apiKey: string;
  issueNumber: number;
  style: MagazineArtStyle;
  candidates: MagazineCandidate[];
  highlights: MagazineHighlightInput[];
  topics: string[];
  learnedTopics: string[];
  recentIssueTitles: string[];
}): Promise<PlannedMagazineIssue> {
  const allTopics = Array.from(new Set([...topics, ...learnedTopics])).slice(
    0,
    14,
  );

  if (candidates.length === 0 && allTopics.length === 0 && highlights.length === 0) {
    return buildFallbackPlan({ candidates, topics: allTopics, highlights });
  }

  const candidateLines = candidates.slice(0, 28).map((item) => {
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
    allTopics.length > 0
      ? `Reader's followed and learned topics: ${allTopics.join(", ")}`
      : "",
    candidateLines.length > 0
      ? `Candidates from the past week:\n${candidateLines.join("\n")}`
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
    const planned = result.output;
    const validIds = new Set(candidates.map((c) => c.id));
    const seen = new Set<string>();
    const existingPieces = planned.existingPieces.filter((piece) => {
      if (!validIds.has(piece.candidateId) || seen.has(piece.candidateId)) {
        return false;
      }
      seen.add(piece.candidateId);
      return true;
    });

    const commissionedPieces = planned.commissionedPieces.map((piece) => ({
      ...piece,
      supportCandidateIds: piece.supportCandidateIds.filter((id) =>
        validIds.has(id),
      ),
    }));

    return {
      themeTitle: planned.themeTitle.trim(),
      coverVisualBrief: planned.coverVisualBrief.trim(),
      coverAlt: planned.coverAlt.trim(),
      existingPieces,
      commissionedPieces:
        commissionedPieces.length > 0
          ? commissionedPieces
          : buildFallbackPlan({ candidates, topics: allTopics, highlights })
              .commissionedPieces,
      includeMarginalia: planned.includeMarginalia && highlights.length >= 2,
    };
  } catch (error) {
    console.error("Magazine planner fallback triggered:", error);
    return buildFallbackPlan({ candidates, topics: allTopics, highlights });
  }
}
