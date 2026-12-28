import { createOpenAI } from "@ai-sdk/openai";
import { generateText, Output } from "ai";
import { z } from "zod";
import {
  editorialGraphicSchema,
  type EditorialGraphic,
} from "./magazine-graphics";
import type { BriefFormat } from "./research-subject";

export type BriefAccent = "slate" | "terracotta" | "moss" | "ochre";

export type BriefExplainerGraphic = {
  kind: "graphic";
  afterHeading: string;
  graphic: EditorialGraphic;
};

export type BriefExplainerPlatePlan = {
  kind: "plate";
  afterHeading: string;
  title: string;
  caption: string;
  alt: string;
  visualBrief: string;
};

export type BriefExplainerPlan =
  | BriefExplainerGraphic
  | BriefExplainerPlatePlan;

export type BriefExplainerResolved =
  | BriefExplainerGraphic
  | {
      kind: "plate";
      afterHeading: string;
      title: string;
      caption: string;
      alt: string;
      imageUrl: string;
    };

export type BriefVisualPlan = {
  accent: BriefAccent;
  intro: {
    visualBrief: string;
    alt: string;
  };
  explainers: BriefExplainerPlan[];
};

export type BriefMarkdownSegment =
  | { kind: "markdown"; markdown: string }
  | { kind: "visual"; visual: BriefExplainerResolved };

export type BriefAccentSpec = {
  slug: BriefAccent;
  name: string;
  pigment: string;
  lightHex: string;
  darkHex: string;
};

export const BRIEF_ACCENT_PALETTES: Readonly<Record<BriefAccent, BriefAccentSpec>> = {
  slate: {
    slug: "slate",
    name: "Prussian Slate Indigo",
    pigment: "muted Prussian slate indigo (#2e4a62)",
    lightHex: "#2e4a62",
    darkHex: "#84acc9",
  },
  terracotta: {
    slug: "terracotta",
    name: "Burnt Sienna Terracotta",
    pigment: "muted burnt sienna terracotta (#a24c34)",
    lightHex: "#a24c34",
    darkHex: "#e0866b",
  },
  moss: {
    slug: "moss",
    name: "Botanical Ink Moss",
    pigment: "muted botanical slate moss (#3b5b47)",
    lightHex: "#3b5b47",
    darkHex: "#85bc9b",
  },
  ochre: {
    slug: "ochre",
    name: "Antique Monograph Ochre",
    pigment: "muted antique raw ochre (#9c732a)",
    lightHex: "#9c732a",
    darkHex: "#dbb162",
  },
};

export const MAX_BRIEF_EXPLAINERS = 2;
export const MAX_BRIEF_EXPLAINER_PLATES = 1;

const BRIEF_STYLE_CORE = [
  "Medium: Quiet tactile editorial ink drawing and fine stone lithograph print on warm archival rag paper (#f4f0e8), delicate dry-brush and architectural pen linework, restrained stippling and cross-hatching, subtle matte cotton paper grain — inspired by The New Yorker, Aeon, and vintage scientific/architectural monographs.",
  "Composition: Wide 16:9 horizontal editorial plate with generous uncluttered archival paper breathing room and poised visual balance.",
  "Strict Negative Constraints: Absolutely NO text, NO letters, NO words, NO numbers, NO captions, NO labels, NO borders, NO frames, NO watermarks, NO photorealism, NO 3D glossy renders, NO glowing neon, NO sci-fi holograms, NO literal computer monitors or glowing brains.",
];

export function buildBriefIntroPrompt({
  title,
  visualBrief,
  accent,
}: {
  title: string;
  visualBrief: string;
  accent: BriefAccent;
}): string {
  const palette = BRIEF_ACCENT_PALETTES[accent];
  return [
    `Create a full-bleed 16:9 horizontal editorial opening illustration for an analytical essay titled "${title}".`,
    "",
    "Art Direction (Queue Research Briefs):",
    ...BRIEF_STYLE_CORE,
    `Palette: Warm archival rag paper ground (#f4f0e8) occupying at least 60% of the visual field, deep warm charcoal-sumi ink (#1d1b18), soft graphite midtones (#6e6a62), and a single quiet accent wash of ${palette.pigment}.`,
    "",
    "Visual Metaphor & Scene:",
    visualBrief,
    "",
    "Output clean edge-to-edge 16:9 artwork with zero text, zero letters, zero numbers, and zero borders.",
  ].join("\n");
}

export function buildBriefExplainerPlatePrompt({
  briefTitle,
  plateTitle,
  visualBrief,
  accent,
  hasIntroReference,
}: {
  briefTitle: string;
  plateTitle: string;
  visualBrief: string;
  accent: BriefAccent;
  hasIntroReference: boolean;
}): string {
  const palette = BRIEF_ACCENT_PALETTES[accent];
  return [
    hasIntroReference
      ? `Create a full-bleed 16:9 horizontal editorial diagrammatic illustration matching the EXACT ink linework, warm archival rag paper (#f4f0e8), lithograph texture, and restrained palette of the attached opening illustration.`
      : `Create a full-bleed 16:9 horizontal editorial diagrammatic monograph illustration for "${briefTitle}".`,
    "",
    "Explanatory Plate Direction:",
    ...BRIEF_STYLE_CORE,
    `Palette: Warm archival rag paper (#f4f0e8), crisp charcoal drafting ink (#1d1b18), soft graphite shading (#6e6a62), and ${palette.pigment} reserved strictly to highlight the active mechanism, bottleneck, or focal contrast.`,
    "Diagrammatic Clarity: Use visual storytelling — clean architectural cutaways, layered strata, exploded assemblies, paired before-and-after silhouettes, or clear directional ink cues — so the concept reads at a glance without any text inside the drawing.",
    "",
    `Concept to Illuminate ("${plateTitle}"):`,
    visualBrief,
    "",
    "Use the reference image strictly for medium, paper grain, ink weight, and color harmony — draw a fresh, genuinely explanatory schematic or conceptual plate. Output edge-to-edge 16:9 artwork with zero text, zero letters, zero numbers, and zero borders.",
  ].join("\n");
}

const FENCE_RE = /^\s*(`{3,}|~{3,})/;
const H2_RE = /^##\s+(.+?)\s*#*\s*$/;
const SOURCES_HEADING_RE = /^sources$/i;

export function normalizeHeadingKey(heading: string): string {
  return heading
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Extracts `## Heading` section headings from markdown, excluding `## Sources` and fenced code blocks. */
export function extractBriefSectionHeadings(markdown: string): string[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const headings: string[] = [];
  let fenceChar: "`" | "~" | null = null;
  let fenceLength = 0;

  for (const line of lines) {
    if (fenceChar) {
      const closeMatch = FENCE_RE.exec(line);
      if (
        closeMatch &&
        closeMatch[1][0] === fenceChar &&
        closeMatch[1].length >= fenceLength &&
        line.trim().length === closeMatch[1].length
      ) {
        fenceChar = null;
        fenceLength = 0;
      }
      continue;
    }
    const openMatch = FENCE_RE.exec(line);
    if (openMatch) {
      fenceChar = openMatch[1][0] as "`" | "~";
      fenceLength = openMatch[1].length;
      continue;
    }
    const h2 = H2_RE.exec(line.trim());
    if (!h2) {
      continue;
    }
    const heading = h2[1].trim();
    if (!heading || SOURCES_HEADING_RE.test(heading)) {
      continue;
    }
    headings.push(heading);
  }

  return headings;
}

type RawSectionBlock = {
  heading: string | null;
  isSources: boolean;
  lines: string[];
};

function parseBriefBlocks(markdown: string): RawSectionBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: RawSectionBlock[] = [];
  let current: RawSectionBlock = { heading: null, isSources: false, lines: [] };
  let fenceChar: "`" | "~" | null = null;
  let fenceLength = 0;

  for (const line of lines) {
    if (fenceChar) {
      current.lines.push(line);
      const closeMatch = FENCE_RE.exec(line);
      if (
        closeMatch &&
        closeMatch[1][0] === fenceChar &&
        closeMatch[1].length >= fenceLength &&
        line.trim().length === closeMatch[1].length
      ) {
        fenceChar = null;
        fenceLength = 0;
      }
      continue;
    }
    const openMatch = FENCE_RE.exec(line);
    if (openMatch) {
      fenceChar = openMatch[1][0] as "`" | "~";
      fenceLength = openMatch[1].length;
      current.lines.push(line);
      continue;
    }
    const h2 = H2_RE.exec(line.trim());
    if (h2) {
      if (current.lines.some((l) => l.trim().length > 0)) {
        blocks.push(current);
      }
      const heading = h2[1].trim();
      current = {
        heading,
        isSources: SOURCES_HEADING_RE.test(heading),
        lines: [line],
      };
      continue;
    }
    current.lines.push(line);
  }

  if (current.lines.some((l) => l.trim().length > 0)) {
    blocks.push(current);
  }
  return blocks;
}

/**
 * Interleaves resolved inline explanatory visuals into brief markdown right after
 * their anchored `##` section (always keeping `## Sources` at the end).
 */
export function splitBriefMarkdownWithVisuals(
  markdown: string,
  visuals: readonly BriefExplainerResolved[],
): BriefMarkdownSegment[] {
  const trimmed = markdown.trim();
  if (!trimmed) {
    return [];
  }
  if (visuals.length === 0) {
    return [{ kind: "markdown", markdown: trimmed }];
  }

  const blocks = parseBriefBlocks(trimmed);
  if (blocks.length === 0) {
    return [{ kind: "markdown", markdown: trimmed }];
  }

  // Map normalized heading -> block index (first match wins, excluding Sources).
  const blockIndexByKey = new Map<string, number>();
  let lastContentBlockIdx = -1;
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]!;
    if (block.isSources) {
      continue;
    }
    lastContentBlockIdx = i;
    if (block.heading) {
      const key = normalizeHeadingKey(block.heading);
      if (key && !blockIndexByKey.has(key)) {
        blockIndexByKey.set(key, i);
      }
    }
  }

  const visualsAfterBlock = new Map<number, BriefExplainerResolved[]>();
  const pushAfter = (idx: number, visual: BriefExplainerResolved) => {
    const list = visualsAfterBlock.get(idx) ?? [];
    list.push(visual);
    visualsAfterBlock.set(idx, list);
  };

  for (const visual of visuals) {
    const key = normalizeHeadingKey(visual.afterHeading);
    const matchedIdx = key ? blockIndexByKey.get(key) : undefined;
    const targetIdx =
      matchedIdx !== undefined
        ? matchedIdx
        : lastContentBlockIdx >= 0
          ? lastContentBlockIdx
          : blocks.length - 1;
    pushAfter(targetIdx, visual);
  }

  const segments: BriefMarkdownSegment[] = [];
  let pendingMarkdown: string[] = [];

  const flushMarkdown = () => {
    const joined = pendingMarkdown.join("\n\n").trim();
    if (joined) {
      segments.push({ kind: "markdown", markdown: joined });
    }
    pendingMarkdown = [];
  };

  for (let i = 0; i < blocks.length; i += 1) {
    const blockText = blocks[i]!.lines.join("\n").trim();
    if (blockText) {
      pendingMarkdown.push(blockText);
    }
    const attached = visualsAfterBlock.get(i);
    if (attached && attached.length > 0) {
      flushMarkdown();
      for (const visual of attached) {
        segments.push({ kind: "visual", visual });
      }
    }
  }
  flushMarkdown();

  return segments;
}

const briefVisualPlanSchema = z.object({
  accent: z
    .enum(["slate", "terracotta", "moss", "ochre"])
    .describe(
      "One quiet editorial ink accent harmonizing with the subject: slate (systems, computing, science), terracotta (economics, policy, history, human craft), moss (ecology, biology, cities, tools), ochre (culture, design, philosophy, media).",
    ),
  intro: z.object({
    visualBrief: z
      .string()
      .min(24)
      .max(420)
      .describe(
        "Concrete poetic editorial ink/lithograph scene symbolizing the brief's core tension or subject. Generous negative space, no text/letters/numbers, no glowing brains or computer monitors.",
      ),
    alt: z
      .string()
      .min(12)
      .max(200)
      .describe("Plain accessible alt text describing the introductory illustration."),
  }),
  explainers: z
    .array(
      z.discriminatedUnion("kind", [
        z.object({
          kind: z.literal("graphic"),
          afterHeading: z
            .string()
            .describe(
              "Exact ## section heading from the brief after which this diagram should appear (empty string if the brief has no headings).",
            ),
          graphic: editorialGraphicSchema,
        }),
        z.object({
          kind: z.literal("plate"),
          afterHeading: z
            .string()
            .describe(
              "Exact ## section heading from the brief after which this explanatory illustration plate should appear (empty string if the brief has no headings).",
            ),
          title: z
            .string()
            .min(6)
            .max(84)
            .describe("Crisp editorial figure title naming the mechanism or contrast shown."),
          caption: z
            .string()
            .min(16)
            .max(220)
            .describe(
              "Concise 1 to 2 sentence caption explaining how the illustration maps onto the mechanism or trade-off in the preceding section.",
            ),
          alt: z
            .string()
            .min(12)
            .max(200)
            .describe("Plain accessible alt text describing the explanatory plate."),
          visualBrief: z
            .string()
            .min(24)
            .max(420)
            .describe(
              "Concrete diagrammatic editorial ink cutaway, layered cross-section, or visual contrast scene illustrating the concept without any text, letters, or numbers inside the drawing.",
            ),
        }),
      ]),
    )
    .max(MAX_BRIEF_EXPLAINERS)
    .describe(
      "Zero to two inline explanatory visuals anchored after the exact section they clarify. Use at most one 'plate' per brief. Omit explainers when prose alone is clearer.",
    ),
});

const BRIEF_VISUAL_PLANNER_SYSTEM = `You are the visual editor and information designer for Queue's Research Briefs.

You receive a finished analytical brief and design TWO kinds of visuals that make it clearer and more inviting to read:
1. One quiet introductory editorial illustration ("intro") in Queue's archival ink & lithograph monograph aesthetic (wide 16:9 landscape, warm off-white rag paper, charcoal linework, one restrained accent wash). Ground it in a concrete visual metaphor or physical object from the piece. Avoid clichés (no glowing brains, neon circuits, laptops, or generic icons) and NEVER include text, letters, or numbers inside the drawing.
2. Zero to two inline explanatory illustrations ("explainers") anchored directly after the exact section heading ("afterHeading") where that concept is explained:
   - Choose kind="graphic" (theme-native crisp vector diagram) whenever labeled structure, numbers, dates, named pipeline steps, or explicit opposing positions make the section sharper:
     * "flow": 3 to 5 sequential stages showing how a technical, institutional, or causal mechanism works (optional short arrowLabel between stages).
     * "comparison": opposing camps, architectural approaches, or before/after axes.
     * "timeline": concrete historical phases or recent inflection dates explicitly present in the text.
     * "metrics": 2 to 4 concrete numbers or statistics explicitly stated in the brief — NEVER invent, round up, or extrapolate figures not in the text.
     * "framework": 3 to 4 distinct structural pillars or interacting forces explained in the brief.
   - Choose kind="plate" (archival monograph diagrammatic illustration — AT MOST ONE per brief) when a spatial, layered, physical, biological, architectural, or conceptual cutaway/contrast explains the section's mechanism better than boxes and labels. Pair it with a crisp title and explanatory caption (and keep the drawing itself completely free of text or letters).
   - Never pad a short piece: for a concise field_note, 0 or 1 explainer is usually best; for a longer deep_dive, debate_map, or state_of_play, 1 or 2 well-placed explainers (for example, one vector graphic + one explanatory plate, or two complementary graphics) placed after different sections is ideal.
   - Every fact, number, date, and mechanism in an explainer MUST come strictly from the brief text.`;

export function normalizeBriefVisualPlan(
  plan: BriefVisualPlan,
  headings: readonly string[],
): BriefVisualPlan {
  const headingByKey = new Map<string, string>();
  for (const heading of headings) {
    const key = normalizeHeadingKey(heading);
    if (key && !headingByKey.has(key)) {
      headingByKey.set(key, heading);
    }
  }

  const usedHeadings = new Set<string>();
  const explainers: BriefExplainerPlan[] = [];
  let plateCount = 0;

  for (const item of plan.explainers) {
    if (explainers.length >= MAX_BRIEF_EXPLAINERS) {
      break;
    }
    if (item.kind === "plate") {
      if (plateCount >= MAX_BRIEF_EXPLAINER_PLATES) {
        continue;
      }
      plateCount += 1;
    }

    const key = normalizeHeadingKey(item.afterHeading);
    let resolvedHeading = key ? headingByKey.get(key) : undefined;
    if (!resolvedHeading && headings.length > 0) {
      // Pick a sensible unused content heading (prefer first/middle rather than repeating).
      const unused = headings.find((h) => !usedHeadings.has(normalizeHeadingKey(h)));
      resolvedHeading = unused ?? headings[Math.floor(headings.length / 2)];
    } else if (
      resolvedHeading &&
      headings.length > 1 &&
      usedHeadings.has(normalizeHeadingKey(resolvedHeading))
    ) {
      const alternate = headings.find(
        (h) => !usedHeadings.has(normalizeHeadingKey(h)),
      );
      if (alternate) {
        resolvedHeading = alternate;
      }
    }

    const finalHeading = resolvedHeading ?? "";
    if (finalHeading) {
      usedHeadings.add(normalizeHeadingKey(finalHeading));
    }

    if (item.kind === "graphic") {
      explainers.push({
        kind: "graphic",
        afterHeading: finalHeading,
        graphic: item.graphic,
      });
    } else {
      explainers.push({
        kind: "plate",
        afterHeading: finalHeading,
        title: item.title.trim(),
        caption: item.caption.trim(),
        alt: item.alt.trim(),
        visualBrief: item.visualBrief.trim(),
      });
    }
  }

  return {
    accent: plan.accent,
    intro: {
      visualBrief: plan.intro.visualBrief.trim(),
      alt: plan.intro.alt.trim(),
    },
    explainers,
  };
}

export function buildFallbackBriefVisualPlan({
  title,
  subject,
}: {
  title: string;
  subject?: string;
}): BriefVisualPlan {
  const focus = (subject || title).replace(/\s+/g, " ").trim();
  return {
    accent: "slate",
    intro: {
      visualBrief: `Minimalist archival editorial ink and stone lithograph metaphor evoking "${focus}" through poised architectural lines, balanced geometric tension, and generous warm paper breathing room.`,
      alt: `Editorial ink and lithograph illustration for ${title}.`,
    },
    explainers: [],
  };
}

function stripBriefForVisualPlanner(markdown: string): string {
  // Drop trailing ## Sources section so the visual planner grounds only in prose.
  const withoutSources = markdown.replace(/\n##\s+Sources\s*\n[\s\S]*$/i, "");
  return withoutSources
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+\n/g, "\n")
    .trim()
    .slice(0, 6500);
}

export async function planBriefVisuals({
  apiKey,
  title,
  subject,
  format,
  body,
}: {
  apiKey?: string;
  title: string;
  subject?: string;
  format?: BriefFormat;
  body: string;
}): Promise<BriefVisualPlan> {
  const fallback = buildFallbackBriefVisualPlan({ title, subject });
  if (!apiKey) {
    return fallback;
  }

  const headings = extractBriefSectionHeadings(body);
  const cleanedBody = stripBriefForVisualPlanner(body);
  if (!cleanedBody) {
    return fallback;
  }

  const promptParts = [
    `Brief Title: ${title}`,
    subject ? `Core Subject: ${subject}` : null,
    format ? `Editorial Lens: ${format}` : null,
    headings.length > 0
      ? `Exact section headings available for afterHeading:\n${headings.map((h) => `- ${h}`).join("\n")}`
      : "This brief has no section headings (use empty string \"\" for afterHeading if adding an explainer).",
    "",
    "Brief Text:",
    cleanedBody,
  ].filter((part): part is string => part !== null);

  try {
    const openai = createOpenAI({ apiKey });
    const result = await generateText({
      model: openai("gpt-5.4-mini"),
      system: BRIEF_VISUAL_PLANNER_SYSTEM,
      prompt: promptParts.join("\n"),
      output: Output.object({ schema: briefVisualPlanSchema }),
    });
    return normalizeBriefVisualPlan(result.output, headings);
  } catch (error) {
    console.warn("Brief visual planner fallback triggered:", error);
    return fallback;
  }
}
