// @vitest-environment node
import { afterEach, expect, test, vi } from "vitest";
import { MAX_PDF_BYTES } from "./article-document";
import { extractArticle } from "./extract-article";
import { extractArticleFromPdf } from "./extract-pdf";

const PROSE =
  "Modern software systems depend on careful observability, disciplined architecture, and clear empirical feedback loops that let teams verify changes quickly without sacrificing reliability or long-term maintainability across distributed services.";

const PDF_URL =
  "https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("extracts title, author, and paragraphs from a PDF", async () => {
  const bytes = pdfDocument({
    title: "State of AI-assisted Software Development",
    author: "Google",
    lines: [
      { y: 720, text: "Teams ship faster when feedback stays close to the code." },
      { y: 704, text: "Wrapped lines stay in one develop-" },
      { y: 688, text: "ment when the gap is only a line." },
      { y: 640, text: "A later paragraph starts after a wider gap." },
    ],
  });

  const article = await extractArticleFromPdf(bytes, PDF_URL);

  expect(article.url).toBe(PDF_URL);
  expect(article.title).toBe("State of AI-assisted Software Development");
  expect(article.author).toBe("Google");
  expect(article.source).toBe("services.google.com");
  expect(article.bodyHtml).toContain(
    "Teams ship faster when feedback stays close to the code. Wrapped lines stay in one development when the gap is only a line.",
  );
  expect(article.bodyHtml).toContain("\n\nA later paragraph starts after a wider gap.");
  expect(article.excerpt).toContain("Teams ship faster");
  expect(article.wordCount).toBeGreaterThan(20);
});

test("uses a heading on the first page when a PDF has no title", async () => {
  const bytes = pdfDocument({
    lines: [
      { y: 720, text: "State of AI-assisted Software Development 2025" },
      { y: 680, text: "3" },
      { y: 620, text: "Teams ship faster when feedback stays close to the code." },
      { y: 604, text: "The second line stays with that paragraph." },
    ],
  });

  const article = await extractArticleFromPdf(bytes, PDF_URL);

  expect(article.title).toBe("State of AI-assisted Software Development 2025");
  expect(article.bodyHtml).not.toContain("3");
  expect(article.bodyHtml).toContain("Teams ship faster");
});

test("uses the file name when a PDF has no title", async () => {
  const bytes = pdfDocument({
    lines: [{ y: 720, text: "A report without document metadata." }],
  });

  const article = await extractArticleFromPdf(bytes, PDF_URL);

  expect(article.title).toBe(
    "2025 state of ai assisted software development",
  );
  expect(article.author).toBeUndefined();
  expect(article.bodyHtml).toBe("A report without document metadata.");
});

test("saves a PDF URL from its bytes when the content type is missing", async () => {
  const bytes = pdfDocument({
    title: "State of AI-assisted Software Development",
    author: "Google",
    lines: [{ y: 720, text: "Fetched from a link that does not end in pdf." }],
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      return new Response(Buffer.from(bytes), {
        headers: { "content-type": "application/octet-stream" },
      });
    }),
  );

  const article = await extractArticle("https://cdn.example.com/reports/state");

  expect(article.title).toBe("State of AI-assisted Software Development");
  expect(article.bodyHtml).toBe("Fetched from a link that does not end in pdf.");
});

test("keeps extracting HTML when a .pdf URL returns a web page", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      return new Response(articleHtml(), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }),
  );

  const article = await extractArticle("https://example.com/download.pdf");

  expect(article.title).toBe("Deep Systems Engineering");
  expect(article.bodyHtml).toContain("observability");
});

test("rejects an empty PDF and a PDF that is not a document", async () => {
  const empty = pdfDocument({ lines: [] });
  await expect(extractArticleFromPdf(empty, PDF_URL)).rejects.toThrow(
    "That PDF has no extractable text.",
  );

  const broken = new TextEncoder().encode("%PDF-1.4\nthis is not a pdf");
  await expect(extractArticleFromPdf(broken, PDF_URL)).rejects.toThrow(
    "Could not extract text from that PDF.",
  );
});

test("rejects a PDF over the size limit before parsing it", async () => {
  const bytes = pdfDocument({
    lines: [{ y: 720, text: "This body is smaller than the declared length." }],
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      return new Response(Buffer.from(bytes), {
        headers: {
          "content-type": "application/pdf",
          "content-length": String(MAX_PDF_BYTES + 1),
        },
      });
    }),
  );

  await expect(extractArticle(PDF_URL)).rejects.toThrow(
    "This PDF exceeds Reader’s 64 MiB limit.",
  );
});

test("stops reading a PDF stream once it passes the size limit", async () => {
  const chunk = new Uint8Array(1024 * 1024);
  chunk.set([0x25, 0x50, 0x44, 0x46], 0);
  const maxPulls = MAX_PDF_BYTES / chunk.byteLength + 10;
  let pulls = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls += 1;
      if (pulls > maxPulls) {
        controller.close();
        return;
      }
      controller.enqueue(chunk);
    },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      return new Response(stream, {
        headers: { "content-type": "application/octet-stream" },
      });
    }),
  );

  await expect(extractArticle("https://cdn.example.com/huge")).rejects.toThrow(
    "This PDF exceeds Reader’s 64 MiB limit.",
  );
  expect(pulls).toBeLessThan(maxPulls);
});

test("reports the HTTP status when a document URL fails", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("missing", { status: 404 })),
  );

  await expect(extractArticle("https://example.com/missing")).rejects.toThrow(
    "Request failed with error code 404",
  );
});

function articleHtml(): string {
  return `<!doctype html>
<html>
  <head><title>Deep Systems Engineering</title></head>
  <body>
    <article>
      <h1>Deep Systems Engineering</h1>
      <p>${PROSE}</p>
      <p>${PROSE}</p>
      <p>${PROSE}</p>
    </article>
  </body>
</html>`;
}

function pdfEscape(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function pdfDocument(options: {
  title?: string;
  author?: string;
  lines: Array<{ y: number; text: string }>;
}): Uint8Array {
  const commands = ["BT", "/F1 12 Tf"];
  for (const line of options.lines) {
    commands.push(`1 0 0 1 72 ${line.y} Tm`, `(${pdfEscape(line.text)}) Tj`);
  }
  commands.push("ET");
  const stream = `${commands.join("\n")}\n`;
  const info = [
    options.title ? `/Title (${pdfEscape(options.title)})` : "",
    options.author ? `/Author (${pdfEscape(options.author)})` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    `6 0 obj\n<< ${info} >>\nendobj\n`,
  ];
  let body = "%PDF-1.4\n";
  const offsets = [0];
  for (const object of objects) {
    offsets.push(Buffer.byteLength(body));
    body += object;
  }
  const xrefAt = Buffer.byteLength(body);
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index <= objects.length; index++) {
    xref += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(`${body}${xref}${trailer}`));
}
