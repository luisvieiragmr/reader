import { describe, expect, test } from "vitest";
import type { PrintPieceInput } from "../../shared/magazine-print";
import {
  buildPrintBodyHtml,
  buildPrintStylesheet,
  buildStandalonePrintHtmlDocument,
  renderPrintMarkdownToHtml,
  type PrintIssueInput,
} from "./magazine-print-document";

const sampleIssue: PrintIssueInput = {
  issueNumber: 3,
  title: "Quiet Machines",
  dateLabel: "Friday, December 26",
  artStyleSlug: "bauhaus",
  artStyleName: "Bauhaus Geometric Print",
  coverInk: "dark",
  accentColor: "#c9352b",
  coverUrl: "https://storage.example/cover.png",
  openQuestions: [
    "What deserves slowness this week?",
    "Which assumption shifted?",
  ],
};

const samplePieces: PrintPieceInput[] = [
  {
    _id: "p1",
    position: 0,
    slug: "finite-media",
    kind: "commissioned",
    title: "On Finite Media",
    byline: "Queue Editorial",
    wordCount: 950,
    artUrl: "https://storage.example/plate1.png",
    printRole: "feature",
    printDeck: "Why bounded editions invite calmer reading.",
    pullQuote: "Finite pages create calm focus.",
    graphic: {
      kind: "framework",
      title: "Print Pillars",
      nodes: [
        { label: "Trim", detail: "A5 148x210mm." },
        { label: "Bleed", detail: "3mm EU standard." },
        { label: "Stock", detail: "90gsm uncoated." },
      ],
    },
    bodyHtml: [
      "Paragraph one cites [Works in Progress](https://worksinprogress.co/a).",
      "",
      "Paragraph two develops the argument.",
      "",
      "Paragraph three examines European print shops.",
      "",
      "Paragraph four explores typography.",
      "",
      "Paragraph five closes cleanly.",
    ].join("\n"),
  },
  {
    _id: "p2",
    position: 1,
    slug: "short-dispatch",
    kind: "bookmark",
    title: "Short Signal",
    sourceLabel: "x.com",
    wordCount: 180,
    artUrl: null,
    printRole: "dispatch",
    printDeck: "A brief dispatch condensed for print.",
    bodyHtml: "<p>Quick note.</p>",
  },
  {
    _id: "p3",
    position: 2,
    slug: "ephemeral-news",
    kind: "brief",
    title: "Yesterday's Release",
    wordCount: 300,
    artUrl: null,
    printRole: "digital_only",
    bodyHtml: "<p>News item.</p>",
  },
];

describe("A5 print document generator", () => {
  test("renders print markdown with superscript citations and weaves pull quotes into longer features", () => {
    const md = [
      "First paragraph[^1].",
      "",
      "Second paragraph.",
      "",
      "Third paragraph.",
      "",
      "Fourth paragraph.",
      "",
      "Fifth paragraph.",
    ].join("\n");
    const html = renderPrintMarkdownToHtml(md, {
      pullQuote: "Finite pages create calm focus.",
    });
    expect(html).toContain('<sup class="p-cite" aria-label="Source 1">1</sup>');
    expect(html).toContain('class="p-pullquote"');
    expect(html).toContain("Finite pages create calm focus.");
  });

  test("builds interior HTML with spread plates, graphics, dispatches, colophon QR, and excludes digital_only pieces", () => {
    const body = buildPrintBodyHtml(sampleIssue, samplePieces, {
      part: "interior",
      binding: "saddle_stitch",
      bleed: true,
      cropMarks: true,
      notesPagesCount: 2,
      digitalIssueUrl: "https://queue.example/magazine/3",
      qrSvgMarkup: "<svg><rect /></svg>",
    });

    expect(body).toContain("On Finite Media");
    expect(body).toContain("p-plate-page");
    expect(body).toContain("mag-graphic");
    expect(body).toContain("Short Signal");
    expect(body).toContain("Notes &amp; Sources");
    expect(body).toContain("worksinprogress.co");
    expect(body).toContain('data-notes-index="2"');
    expect(body).toContain("https://queue.example/magazine/3");
    // Digital-only piece stays out of print interior.
    expect(body).not.toContain("Yesterday&#39;s Release");
    // Interior PDF must not include outer cover pages.
    expect(body).not.toContain("p-cover-page");
  });

  test("sets the letter opposite the contents and credits excerpts on older issues", () => {
    const options = {
      part: "proof",
      binding: "saddle_stitch",
      bleed: true,
      cropMarks: false,
    } as const;
    const letter = {
      title: "Where do you stop?",
      body: "A & B.\n\nSecond thought.",
    };
    const proof = buildPrintBodyHtml(
      { ...sampleIssue, printLetter: letter },
      samplePieces,
      options,
    );
    expect(proof).toContain("<p>A &amp; B.</p><p>Second thought.</p>");
    expect(proof.indexOf("Second thought.")).toBeLessThan(
      proof.indexOf("In this issue"),
    );
    expect(buildPrintBodyHtml(sampleIssue, samplePieces, options)).toContain(
      "<footer>On Finite Media · Queue Editorial</footer>",
    );
    expect(
      buildPrintBodyHtml(
        { ...sampleIssue, printLetter: letter },
        samplePieces,
        { ...options, part: "interior" },
      ),
    ).not.toContain("Second thought.");
  });

  test("builds exact A5 press stylesheet for interior bleed and full-wrap cover", () => {
    const interiorCss = buildPrintStylesheet(sampleIssue, {
      part: "interior",
      binding: "saddle_stitch",
      bleed: true,
      cropMarks: true,
    });
    expect(interiorCss).toContain("size: 148mm 210mm;");
    expect(interiorCss).toContain("bleed: 3mm;");
    expect(interiorCss).toContain("marks: crop;");
    expect(interiorCss).toContain(".p-toc-page");

    const coverCss = buildPrintStylesheet(sampleIssue, {
      part: "cover",
      binding: "perfect_bound",
      bleed: true,
      cropMarks: false,
      spineWidthMm: 4.5,
    });
    expect(coverCss).toContain("size: 306.5mm 216mm;");
  });

  test("wraps standalone HTML with PagedModule Previewer bootstrapping", () => {
    const doc = buildStandalonePrintHtmlDocument(
      sampleIssue,
      samplePieces,
      {
        part: "proof",
        binding: "saddle_stitch",
        bleed: true,
        cropMarks: false,
      },
      { pagedJsUrl: "/vendor/paged.min.js", screenPreview: true },
    );
    expect(doc).toContain('src="/vendor/paged.min.js"');
    expect(doc).toContain("window.PagedModule || window.Paged");
    expect(doc).toContain('"queue-print.css"');
  });
});
