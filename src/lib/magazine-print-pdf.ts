import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { chromium, type Browser } from "playwright-core";
import type { MagazinePrintRole } from "../../shared/magazine-graphics";
import {
  calculatePrintImposition,
  type PrintArtDirection,
  type PrintBinding,
  type PrintImposition,
  type PrintPieceInput,
} from "../../shared/magazine-print";
import {
  buildStandalonePrintHtmlDocument,
  type PrintIssueInput,
} from "./magazine-print-document";
import { loadPrintFonts } from "./magazine-print-fonts";
import { generateColophonQrSvg } from "./magazine-qr";

export class PrintBrowserUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PrintBrowserUnavailableError";
  }
}

const LOCAL_CHROME_CANDIDATES = [
  process.env.CHROME_EXECUTABLE_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter((candidate): candidate is string => Boolean(candidate));

let cachedPagedJsSource: string | null = null;

async function loadPagedJsSource(): Promise<string> {
  if (cachedPagedJsSource) {
    return cachedPagedJsSource;
  }
  const bundlePath = path.join(
    process.cwd(),
    "public",
    "vendor",
    "paged.min.js",
  );
  cachedPagedJsSource = await readFile(bundlePath, "utf8");
  return cachedPagedJsSource;
}

async function openPrintBrowser(): Promise<{
  browser: Browser;
  close: () => Promise<void>;
}> {
  const remoteWs = process.env.PDF_BROWSER_WS_ENDPOINT?.trim();
  if (remoteWs) {
    const browser = await chromium.connectOverCDP(remoteWs);
    return {
      browser,
      close: async () => {
        await browser.close().catch(() => {});
      },
    };
  }

  const executablePath = LOCAL_CHROME_CANDIDATES.find((candidate) =>
    existsSync(candidate),
  );
  if (!executablePath) {
    throw new PrintBrowserUnavailableError(
      "Headless Chrome is not available in this environment. Set PDF_BROWSER_WS_ENDPOINT or CHROME_EXECUTABLE_PATH, or use Print / Save PDF directly from the Print Studio preview.",
    );
  }

  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--font-render-hinting=none",
    ],
  });
  return {
    browser,
    close: async () => {
      await browser.close().catch(() => {});
    },
  };
}

async function renderHtmlToPdfBuffer(
  browser: Browser,
  html: string,
): Promise<{ rawPdf: Buffer; pageCount: number; rawInteriorPages?: number }> {
  const context = await browser.newContext({
    viewport: { width: 1200, height: 1600 },
    deviceScaleFactor: 2,
  });
  try {
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: "networkidle", timeout: 45_000 });
    await page.waitForFunction(
      () =>
        (window as unknown as { __QUEUE_PAGED_DONE__?: boolean })
          .__QUEUE_PAGED_DONE__ === true,
      undefined,
      { timeout: 45_000 },
    );

    const pagedError = await page.evaluate(
      () =>
        (window as unknown as { __QUEUE_PAGED_ERROR__?: string })
          .__QUEUE_PAGED_ERROR__ ?? null,
    );
    if (pagedError) {
      throw new Error(`Paged.js layout failed: ${pagedError}`);
    }

    const pageCount = await page.evaluate(
      () =>
        (window as unknown as { __QUEUE_PAGE_COUNT__?: number })
          .__QUEUE_PAGE_COUNT__ ?? 0,
    );

    const rawInteriorPages = await page.evaluate(
      () =>
        (window as unknown as { __QUEUE_RAW_INTERIOR__?: number })
          .__QUEUE_RAW_INTERIOR__,
    );
    await page.emulateMedia({ media: "print" });
    const rawPdf = await page.pdf({
      preferCSSPageSize: true,
      printBackground: true,
      margin: { top: "0", right: "0", bottom: "0", left: "0" },
    });

    return { rawPdf, pageCount, rawInteriorPages };
  } finally {
    await context.close().catch(() => {});
  }
}

export type ExportPressPdfArgs = PrintArtDirection & {
  issue: PrintIssueInput;
  pieces: readonly PrintPieceInput[];
  part: "proof" | "interior" | "cover";
  binding: PrintBinding;
  bleed: boolean;
  cropMarks: boolean;
  digitalIssueUrl: string;
  roleOverrides?: Readonly<Record<string, MagazinePrintRole>>;
  explicitInteriorPages?: number;
};

export type ExportPressPdfResult = {
  pdfBytes: Uint8Array;
  pageCount: number;
  imposition: PrintImposition;
  filename: string;
};

/**
 * Generates press-ready A5 PDFs (Interior padded cleanly to 4n pages, Full-Wrap Cover with
 * calculated spine width, or Complete Proof) using Paged.js + headless Chromium + pdf-lib.
 */
export async function exportMagazinePressPdf(
  args: ExportPressPdfArgs,
): Promise<ExportPressPdfResult> {
  const [pagedJsSource, fontCss] = await Promise.all([
    loadPagedJsSource(),
    loadPrintFonts(),
  ]);
  const qrSvgMarkup = await generateColophonQrSvg(args.digitalIssueUrl);
  const { browser, close } = await openPrintBrowser();

  try {
    function render(part: ExportPressPdfArgs["part"], spineWidthMm?: number) {
      const html = buildStandalonePrintHtmlDocument(
        args.issue,
        args.pieces,
        {
          part,
          binding: args.binding,
          bleed: args.bleed,
          cropMarks: args.cropMarks,
          spineWidthMm,
          roleOverrides: args.roleOverrides,
          leadId: args.leadId,
          layouts: args.layouts,
          digitalIssueUrl: args.digitalIssueUrl,
          qrSvgMarkup,
        },
        { pagedJsSource, fontCss },
      );
      return renderHtmlToPdfBuffer(browser, html);
    }

    // Only the interior determines spine width. The proof has two additional
    // cover surfaces at each end, and all notes are already placed in the DOM.
    const measured =
      args.part === "cover" && args.explicitInteriorPages
        ? null
        : await render(args.part === "cover" ? "interior" : args.part);
    const imposition = calculatePrintImposition({
      rawInteriorPages:
        measured?.rawInteriorPages ?? args.explicitInteriorPages ?? 0,
      binding: args.binding,
      bleedMm: args.bleed ? 3 : 0,
    });
    const output =
      args.part === "cover"
        ? await render("cover", imposition.spineWidthMm)
        : measured;
    const expected =
      args.part === "cover"
        ? 1
        : imposition.totalInteriorPages + (args.part === "proof" ? 4 : 0);
    if (!output || output.pageCount !== expected) {
      throw new Error(
        "The number of sheets changed during pagination. Please retry the export.",
      );
    }
    const { rawPdf } = output;

    // Stamp clean press metadata & inspect final PDF page count via pdf-lib.
    const pdfDoc = await PDFDocument.load(rawPdf);
    if (pdfDoc.getPageCount() !== expected) {
      throw new Error(
        "Chromium printed a different number of sheets than the preview.",
      );
    }
    const issuePad = String(args.issue.issueNumber).padStart(2, "0");
    pdfDoc.setTitle(
      `Queue — Issue ${issuePad}: ${args.issue.title} (${args.part})`,
    );
    pdfDoc.setAuthor("Queue Editorial");
    pdfDoc.setSubject(
      `A5 Print Edition (${args.binding === "perfect_bound" ? "Perfect Bound" : "Saddle Stitch"}${
        args.bleed ? ", 3mm bleed" : ""
      })`,
    );
    pdfDoc.setCreator("Queue Print Studio");
    pdfDoc.setProducer("Queue / Paged.js / pdf-lib");
    const pdfBytes = await pdfDoc.save();
    const pageCount = pdfDoc.getPageCount();

    const suffix =
      args.part === "cover"
        ? `cover-${args.binding}`
        : args.part === "interior"
          ? `interior-${pageCount}p`
          : `proof-${pageCount}p`;
    const filename = `queue-issue-${issuePad}-a5-${suffix}.pdf`;

    return { pdfBytes, pageCount, imposition, filename };
  } finally {
    await close();
  }
}
