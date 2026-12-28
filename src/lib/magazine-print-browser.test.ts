// @vitest-environment node
// Run with CHROME_EXECUTABLE_PATH set to a local Chrome or Chromium executable.
import { readFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PrintPieceInput } from "../../shared/magazine-print";
import {
  buildStandalonePrintHtmlDocument,
  type PrintDocumentOptions,
} from "./magazine-print-document";
import { loadPrintFonts } from "./magazine-print-fonts";

function illustration(width: number) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="400"><rect width="100%" height="100%" fill="gold"/></svg>`;
  return "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64");
}

const issue = {
  issueNumber: 3,
  title: "Quiet Machines",
  dateLabel: "Winter",
  artStyleSlug: "bauhaus",
  artStyleName: "Bauhaus",
  coverInk: "dark" as const,
  accentColor: "#c9352b",
  coverUrl: illustration(300),
};
const paragraphs = Array.from(
  { length: 100 },
  (_, i) =>
    `Paragraph${i} in the printed edition must survive each page turn, including the last one. ` +
    "The last sheet of paper brought back a memory of the tree outside our old flat.",
);
const feature: PrintPieceInput = {
  _id: "a",
  position: 0,
  slug: "first",
  title: "On Finite Media",
  kind: "commissioned",
  printDeck: "What happens when a story has a last page?",
  wordCount: 3100,
  bodyHtml: paragraphs.join("\n\n"),
  artUrl: illustration(600),
};
const portrait: PrintPieceInput = {
  ...feature,
  _id: "b",
  position: 1,
  slug: "second",
  title: "The Flip Side",
  kind: "saved",
  printRole: "feature",
  wordCount: 125,
  bodyHtml: paragraphs.slice(0, 4).join("\n\n"),
  artUrl: illustration(300),
};

describe.skipIf(!process.env.CHROME_EXECUTABLE_PATH)(
  "A5 browser and PDF pagination",
  () => {
    let browser: Browser;
    let pagedJsSource: string;
    let fontCss: string;
    beforeAll(async () => {
      pagedJsSource = await readFile("public/vendor/paged.min.js", "utf8");
      fontCss = await loadPrintFonts();
      browser = await chromium.launch({
        executablePath: process.env.CHROME_EXECUTABLE_PATH,
        chromiumSandbox: true,
      });
    });
    afterAll(async () => {
      await browser?.close();
    });

    async function render(
      opts: Partial<PrintDocumentOptions>,
      pieces = [feature, portrait],
      preview = false,
    ) {
      const page = await browser.newPage({ offline: true });
      try {
        const html = buildStandalonePrintHtmlDocument(
          issue,
          pieces,
          {
            part: "proof",
            binding: "saddle_stitch",
            bleed: true,
            cropMarks: false,
            ...opts,
          },
          { pagedJsSource, fontCss, screenPreview: preview },
        );
        await page.setContent(html);
        await page.waitForFunction(() =>
          Reflect.get(window, "__QUEUE_PAGED_DONE__"),
        );
        const result = await page.evaluate(() => {
          const pages = Array.from(
            document.querySelectorAll<HTMLElement>(".pagedjs_page"),
          );
          return {
            error: Reflect.get(window, "__QUEUE_PAGED_ERROR__"),
            raw: Reflect.get(window, "__QUEUE_RAW_INTERIOR__"),
            count: Reflect.get(window, "__QUEUE_PAGE_COUNT__"),
            images: Array.from(document.images, (img) => img.naturalWidth),
            contents: Array.from(
              document.querySelectorAll(".p-toc-page"),
              (el) => el.textContent,
            ),
            destinations: Array.from(
              document.querySelectorAll<HTMLAnchorElement>(".p-toc-link"),
              (link) => {
                const target = document.getElementById(
                  link.getAttribute("href")!.slice(1),
                );
                const offset = document.body.dataset.part === "proof" ? 2 : 0;
                return (
                  pages.findIndex((page) => page.contains(target)) + 1 - offset
                );
              },
            ),
            sheets: pages.map(
              (el) =>
                el.querySelector<HTMLElement>("[data-sheet]")?.dataset.sheet ??
                "text",
            ),
            body: pages
              .flatMap((el) =>
                Array.from(
                  el.querySelectorAll(".p-prose"),
                  (p) => p.textContent,
                ),
              )
              .join("")
              .replace(/\s/g, ""),
            blanks: pages.filter(
              (el) =>
                !el.querySelector("img,.p-notes-page") &&
                !el
                  .querySelector(".pagedjs_page_content,.p-ink-page")
                  ?.textContent?.trim() &&
                !el.querySelector(".p-ink-page")?.textContent?.trim(),
            ).length,
          };
        });
        expect(result.error).toBeUndefined();
        expect(result.images.every((width) => width > 0)).toBe(true);
        expect(result.blanks).toBe(0);
        expect(result.contents.map(Number)).toEqual(result.destinations);
        const pdf = await PDFDocument.load(
          await page.pdf({ preferCSSPageSize: true, printBackground: true }),
        );
        expect(pdf.getPageCount()).toBe(result.count);
        return result;
      } finally {
        await page.close();
      }
    }

    test("keeps all text, plates and references stable at preview zoom and in the press interior", async () => {
      const proof = await render({ previewZoom: 0.74 }, undefined, true);
      const interior = await render({ part: "interior" });
      expect(proof.sheets.slice(2, -2)).toEqual(interior.sheets);
      expect(proof.contents).toEqual(interior.contents);
      expect(proof.contents[0]).toBe("02");
      expect(interior.sheets.slice(1, 3)).toEqual(["opener", "plate"]);
      expect(interior.sheets).toContain("poster");
      expect(proof.raw).toBe(interior.raw);
      expect(interior.count % 4).toBe(0);
      expect(proof.images).toContain(600);
      expect(proof.body).toContain(paragraphs.join("").replace(/\s/g, ""));
      expect(interior.body).toBe(proof.body);
    }, 30000);

    test("reorders a portrait lead and paginates a long headline without art", async () => {
      const missing = {
        ...feature,
        artUrl: null,
        title:
          "What would it mean for the things we read to have an ending of their own?",
      };
      const result = await render(
        { leadId: "b", bleed: false, spreadMode: "single", previewZoom: 1.15 },
        [missing, portrait],
        true,
      );
      expect(result.sheets.slice(3, 5)).toEqual(["opener", "plate"]);
      expect(result.body).toContain("Paragraph99");
    }, 20000);

    test("keeps a multi-page contents list in sync with individual layout choices", async () => {
      const pieces = Array.from({ length: 7 }, (_, i) => ({
        ...portrait,
        title:
          "An unusually long title for a piece of reading with several lines of type " +
          i,
        _id: "id" + i,
        slug: "article-" + i,
        position: i,
        artUrl: i < 2 ? portrait.artUrl : null,
      }));
      const proof = await render(
        { layouts: { id0: "type", id1: "portrait" }, cropMarks: true },
        pieces,
        true,
      );
      const press = await render(
        {
          part: "interior",
          layouts: { id0: "type", id1: "portrait" },
          cropMarks: true,
        },
        pieces,
      );
      expect(proof.sheets.slice(2, -2)).toEqual(press.sheets);
      expect(press.sheets.filter((kind) => kind === "plate")).toHaveLength(1);
      expect(proof.contents).toEqual(press.contents);
      expect(press.contents).toHaveLength(8);
      expect(new Set(press.contents).size).toBe(8);
      expect(press.contents.map(Number)).toEqual(
        press.contents.map(Number).sort((a, b) => a - b),
      );
    }, 30000);

    test("supports a sparse interior and a one-sheet wrap", async () => {
      const sparse = await render({ part: "interior", cropMarks: true }, []);
      expect(sparse.count).toBe(4);
      const wrap = await render({
        part: "cover",
        binding: "perfect_bound",
        spineWidthMm: 5,
      });
      expect(wrap.count).toBe(1);
      expect(wrap.images).toEqual([300, 300]);
    }, 20000);
  },
);
