import { readFile } from "node:fs/promises";
import path from "node:path";

// The isolated iframe and Chromium export cannot inherit next/font from the app.
// Embed the same variable faces in both, including the heavier display weights.
async function fontFace(
  family: string,
  file: Promise<Buffer>,
  style = "normal",
) {
  const bytes = await file;
  return `@font-face {
    font-family: "${family}";
    font-weight: 300 900;
    font-style: ${style};
    src: url(data:font/woff2;base64,${bytes.toString("base64")}) format("woff2");
  }`;
}

let fonts: Promise<string> | undefined;

export function loadPrintFonts() {
  fonts ??= Promise.all([
    fontFace(
      "Figtree",
      readFile(
        path.join(
          process.cwd(),
          "node_modules/@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2",
        ),
      ),
    ),
    fontFace(
      "Source Serif 4",
      readFile(
        path.join(
          process.cwd(),
          "node_modules/@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-normal.woff2",
        ),
      ),
    ),
    fontFace(
      "Source Serif 4",
      readFile(
        path.join(
          process.cwd(),
          "node_modules/@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-italic.woff2",
        ),
      ),
      "italic",
    ),
    fontFace(
      "Geist Mono",
      readFile(
        path.join(
          process.cwd(),
          "node_modules/geist/dist/fonts/geist-mono/GeistMono-Variable.woff2",
        ),
      ),
    ),
  ]).then((faces) => faces.join("\n"));
  return fonts;
}
