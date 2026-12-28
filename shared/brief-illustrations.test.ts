import { describe, expect, test } from "vitest";
import {
  buildBriefExplainerPlatePrompt,
  buildBriefIntroPrompt,
  extractBriefSectionHeadings,
  normalizeBriefVisualPlan,
  splitBriefMarkdownWithVisuals,
  type BriefExplainerResolved,
  type BriefVisualPlan,
} from "./brief-illustrations";
import { renderEditorialGraphicHtml } from "./magazine-graphic-svg";

describe("brief art direction prompts", () => {
  test("builds 16:9 archival lithograph intro and reference-linked explanatory plate prompts", () => {
    const introPrompt = buildBriefIntroPrompt({
      title: "Why WAL Checkpoints Stall Under Burst Writes",
      visualBrief:
        "A stone reservoir sluice gate holding back layered ink rings across warm paper.",
      accent: "slate",
    });
    expect(introPrompt).toContain("16:9 horizontal");
    expect(introPrompt).toContain("archival rag paper");
    expect(introPrompt).toContain("Prussian slate indigo");
    expect(introPrompt).toContain("zero text");

    const platePrompt = buildBriefExplainerPlatePrompt({
      briefTitle: "Why WAL Checkpoints Stall Under Burst Writes",
      plateTitle: "How pinned snapshots block WAL truncation",
      visualBrief:
        "Cross-section showing an active read snapshot pinning an older ink ring while new writes stack ahead of the gate.",
      accent: "slate",
      hasIntroReference: true,
    });
    expect(platePrompt).toContain("attached opening illustration");
    expect(platePrompt).toContain("How pinned snapshots block WAL truncation");
    expect(platePrompt).toContain("16:9");
    expect(platePrompt).toContain("zero text");
  });
});

describe("brief section heading extraction and visual normalization", () => {
  const sampleMarkdown = [
    "An unheaded opening scene introduces a write-heavy SQLite cluster.",
    "",
    "## Inside the WAL ring",
    "",
    "Appends land sequentially in the log.",
    "",
    "```md",
    "## Not a real heading inside code",
    "```",
    "",
    "## Competing replication architectures",
    "",
    "Litestream streams frames asynchronously.",
    "",
    "## Sources",
    "",
    "- [SQLite WAL](https://sqlite.org/wal.html)",
  ].join("\n");

  test("extractBriefSectionHeadings skips fenced code blocks and Sources", () => {
    expect(extractBriefSectionHeadings(sampleMarkdown)).toEqual([
      "Inside the WAL ring",
      "Competing replication architectures",
    ]);
  });

  test("normalizeBriefVisualPlan resolves heading casing, spreads duplicates, and caps plates to 1", () => {
    const rawPlan: BriefVisualPlan = {
      accent: "terracotta",
      intro: {
        visualBrief: "  Archival ink cutaway of concentric rings.  ",
        alt: "  Editorial lithograph of concentric rings.  ",
      },
      explainers: [
        {
          kind: "plate",
          afterHeading: "inside the wal ring!",
          title: "  WAL checkpoint freeze  ",
          caption: "  A long-running reader pins earlier frames.  ",
          alt: "  Diagrammatic lithograph of pinned WAL frames.  ",
          visualBrief: "  Cutaway showing pinned rings and queued writes.  ",
        },
        {
          kind: "plate",
          afterHeading: "Competing replication architectures",
          title: "Second plate should be dropped",
          caption: "Only one Nano Banana plate allowed per brief.",
          alt: "Dropped second plate.",
          visualBrief: "Dropped second plate brief.",
        },
        {
          kind: "graphic",
          afterHeading: "Inside the WAL ring",
          graphic: {
            kind: "flow",
            title: "From write burst to stall",
            steps: [
              { stage: "Append", detail: "Writes append frames to the WAL.", arrowLabel: "accumulates" },
              { stage: "Pin", detail: "A slow reader holds an older snapshot.", arrowLabel: "blocks" },
              { stage: "Stall", detail: "Checkpoint cannot truncate the file." },
            ],
          },
        },
      ],
    };

    const normalized = normalizeBriefVisualPlan(
      rawPlan,
      extractBriefSectionHeadings(sampleMarkdown),
    );

    expect(normalized.explainers).toHaveLength(2);
    expect(normalized.explainers[0]?.kind).toBe("plate");
    expect(normalized.explainers[0]?.afterHeading).toBe("Inside the WAL ring");
    expect(normalized.explainers[1]?.kind).toBe("graphic");
    // Second explainer collided on the same heading so it spreads to the unused heading.
    expect(normalized.explainers[1]?.afterHeading).toBe(
      "Competing replication architectures",
    );
  });

  test("splitBriefMarkdownWithVisuals interleaves graphics and plates after their anchored sections while keeping Sources last", () => {
    const visuals: BriefExplainerResolved[] = [
      {
        kind: "graphic",
        afterHeading: "Inside the WAL ring",
        graphic: {
          kind: "flow",
          title: "WAL lifecycle",
          steps: [
            { stage: "Write", detail: "Frames append sequentially." },
            { stage: "Checkpoint", detail: "Pages merge back into main DB." },
            { stage: "Truncate", detail: "Log resets once readers release." },
          ],
        },
      },
      {
        kind: "plate",
        afterHeading: "Competing replication architectures",
        title: "Streaming vs consensus replication",
        caption: "Async log shipping trades strict quorum for zero write latency overhead.",
        alt: "Archival ink cutaway contrasting single-writer streaming and quorum consensus.",
        imageUrl: "https://convex.example/api/storage/plate-1",
      },
    ];

    const segments = splitBriefMarkdownWithVisuals(sampleMarkdown, visuals);
    expect(segments.map((s) => s.kind)).toEqual([
      "markdown",
      "visual",
      "markdown",
      "visual",
      "markdown",
    ]);

    if (segments[0]?.kind === "markdown") {
      expect(segments[0].markdown).toContain("An unheaded opening scene");
      expect(segments[0].markdown).toContain("## Inside the WAL ring");
      expect(segments[0].markdown).toContain("## Not a real heading inside code");
    }
    expect(segments[1]?.kind === "visual" && segments[1].visual.kind).toBe("graphic");
    if (segments[2]?.kind === "markdown") {
      expect(segments[2].markdown).toContain("## Competing replication architectures");
    }
    expect(segments[3]?.kind === "visual" && segments[3].visual.kind).toBe("plate");
    if (segments[4]?.kind === "markdown") {
      expect(segments[4].markdown).toContain("## Sources");
    }
  });

  test("falls back unmatched visuals right before Sources", () => {
    const visuals: BriefExplainerResolved[] = [
      {
        kind: "graphic",
        afterHeading: "Nonexistent Heading",
        graphic: {
          kind: "metrics",
          title: "Key numbers",
          items: [
            { value: "4 KB", label: "Page size" },
            { value: "1000", label: "Auto-checkpoint threshold" },
          ],
        },
      },
    ];

    const segments = splitBriefMarkdownWithVisuals(sampleMarkdown, visuals);
    expect(segments.map((s) => s.kind)).toEqual([
      "markdown",
      "visual",
      "markdown",
    ]);
    expect(
      segments[2]?.kind === "markdown" &&
        segments[2].markdown.startsWith("## Sources"),
    ).toBe(true);
  });
});

describe("flow editorial graphic rendering", () => {
  test("renderEditorialGraphicHtml renders Mechanism flow steps and arrow labels", () => {
    const html = renderEditorialGraphicHtml({
      kind: "flow",
      title: "Circuit breaker recovery loop",
      caption: "Failing tools isolate before saturating context budgets.",
      steps: [
        { stage: "Detect", detail: "Track consecutive tool timeouts.", arrowLabel: "trips breaker" },
        { stage: "Isolate", detail: "Short-circuit further calls during cooldown.", arrowLabel: "probes" },
        { stage: "Resume", detail: "Restore traffic after a clean health check." },
      ],
    });
    expect(html).toContain('data-graphic-kind="flow"');
    expect(html).toContain("Mechanism");
    expect(html).toContain("Circuit breaker recovery loop");
    expect(html).toContain("trips breaker");
    expect(html).toContain("mag-g-flow");
  });
});
