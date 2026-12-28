import type {
  PrintDocumentOptions,
  PrintIssueInput,
} from "./magazine-print-document";
import { A5_TRIM_MM, PRINT_BLEED_MM } from "../../shared/magazine-print";

// These physical dimensions belong to the standalone print document, shared by
// the iframe and the press renderer. They never enter the application stylesheet.
export function buildPrintStylesheet(
  issue: PrintIssueInput,
  options: PrintDocumentOptions,
) {
  const { width, height } = A5_TRIM_MM;
  const bleed = options.bleed ? PRINT_BLEED_MM : 0;
  const spine =
    options.binding === "perfect_bound"
      ? Math.max(3.2, options.spineWidthMm ?? 4.5)
      : 0;
  const size = `${width * 2 + spine + bleed * 2}mm ${height + bleed * 2}mm`;
  const accent = /^#[0-9a-f]{6}$/i.test(issue.accentColor)
    ? issue.accentColor
    : "#cf321c";
  const common = `
:root {
  --trim: ${width}mm;
  --height: ${height}mm;
  --bleed: ${bleed}mm;
  --mag-paper: ${options.paperTintPreview ? "#faf7ef" : "white"};
  --mag-ink: #141619;
  --mag-ink-muted: #615b52;
  --mag-accent: ${accent};
  --mag-rule: #c4bfb3;
  --night: #0a1020;
  --cream: #fff9e8;
  --p-font-serif: "Source Serif 4", Georgia, serif;
  --p-font-sans: "Figtree", Arial, sans-serif;
  --p-font-mono: "Geist Mono", monospace;
}
* { box-sizing: border-box; }
body, figure, h1, h2, h3, p, blockquote, ol, ul { margin: 0; padding: 0; }
body {
  color: var(--mag-ink);
  font: 9.7pt/1.38 var(--p-font-serif);
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.p-cover-face, .p-backcover-face {
  position: relative; width: 100%; height: 100%; overflow: hidden;
  color: var(--mag-ink); background: #ffda12;
}
.p-cover-img, .p-plate-img {
  position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover;
}
.p-cover-face[data-ink="light"] { color: var(--cream); background: var(--night); }
.p-cover-face:not(:has(img)) {
  background-image: radial-gradient(circle at 34% 64%,var(--mag-accent) 0 24%,transparent 24.2%),
    linear-gradient(130deg,transparent 58%,#204c93 58% 72%,transparent 72%),
    linear-gradient(transparent 85%,#141414 85%);
}
.p-cover-plate {
  position: absolute; inset: calc(6mm + var(--bleed)) calc(9mm + var(--bleed)) auto;
}
.p-cover-plate header {
  display: flex; justify-content: space-between; align-items: center;
  border-bottom: .45mm solid; padding-bottom: 4mm;
}
.p-cover-plate b, .p-backcover-face b {
  font: 900 37pt/.94 var(--p-font-serif); letter-spacing: -.055em;
}
.p-cover-plate p, .p-backcover-face p, .p-kicker, .p-piece-meta {
  font: 800 7.6pt/1.35 var(--p-font-sans); letter-spacing: .12em; text-transform: uppercase;
}
.p-cover-plate p { text-align: right; max-width: 62mm; }
.p-cover-plate h1, .p-opening h2 {
  height: 42mm; margin-top: 2mm; font: 850 69pt/.84 var(--p-font-serif);
  letter-spacing: -.052em; overflow-wrap: anywhere;
}
.p-cover-plate em, .p-opening em { display: block; overflow-wrap: normal; font-weight: 500; }
.p-cover-plate strong, .p-opening strong { display: block; overflow-wrap: normal; text-align: right; font-weight: inherit; }
.p-backcover-face {
  background: var(--night); color: var(--cream);
  display: flex; align-items: center; flex-direction: column; justify-content: flex-end;
  padding: 0 12mm calc(16mm + var(--bleed)); text-align: center;
}
.p-backcover-face figure, .p-backcover-face strong {
  margin: auto; width: 73mm; height: 73mm; overflow: hidden; border-radius: 50%;
  font: 800 155pt/1.2 var(--p-font-serif); background: var(--mag-accent);
}
.p-backcover-face img, .p-opening img { width: 100%; height: 100%; object-fit: cover; object-position: 55% 83%; transform: scale(2.35); transform-origin: 79% 93%; }
.p-backcover-face b { font-size: 27pt; }
.p-backcover-face p { margin-top: 4mm; }
`;
  if (options.part === "cover")
    return (
      common +
      `
@page { size: ${size}; margin: 0; }
.p-cover-wrap {
  display: grid;
  grid-template-columns: ${width + bleed}mm ${spine}mm ${width + bleed}mm;
  width: ${width * 2 + spine + bleed * 2}mm; height: ${height + bleed * 2}mm;
  overflow: hidden; position: relative;
}
.p-cover-wrap > section { overflow: hidden; }
.p-cover-wrap-spine {
  display: flex; align-items: center; justify-content: center;
  background: var(--night); color: var(--cream);
  font: 600 6.5pt var(--p-font-sans); text-transform: uppercase; letter-spacing: .11em;
}
.p-cover-wrap-spine b { writing-mode: vertical-rl; display: ${spine >= 4.2 ? "block" : "none"}; }
${
  options.showFoldGuides
    ? `@media screen {
  .p-cover-wrap::after { content: ""; position: absolute; inset: var(--bleed); border: .2mm dashed currentColor; }
  .p-cover-wrap-spine { outline: .2mm dashed var(--mag-accent); z-index: 1; }
}`
    : ""
}
`
    );
  return (
    common +
    `
${paginationStyles(options)}
.p-kicker { color: var(--mag-accent); }
.p-marker { font-size: 1pt; }
.p-measure { position: absolute; visibility: hidden; width: calc(var(--trim) + 2 * var(--bleed)); height: calc(var(--height) + 2 * var(--bleed)); overflow: hidden; }
.p-contents .p-kicker { color: var(--mag-ink); }
.p-section-title {
  margin: 1.8mm 0 5mm; font: 700 34pt/1 var(--p-font-serif);
  letter-spacing: -.055em; text-wrap: balance; overflow-wrap: anywhere;
}
.p-toc-list { list-style: none; }
.p-toc-item { break-inside: avoid; border-top: .35mm solid; padding: 3mm 0; }
.p-toc-link {
  display: grid; grid-template-columns: 21mm 1fr; gap: 2mm;
  align-items: center; color: inherit; text-decoration: none; overflow-wrap: anywhere;
}
.p-toc-link img { grid-column: 1 / -1; width: 100%; height: 40mm; object-fit: cover; }
.p-toc-item + .p-toc-item .p-toc-link:has(img) { grid-template-columns: 21mm 1fr 31mm; }
.p-toc-item + .p-toc-item img { grid-column: 3; grid-row: 1; height: 25mm; }
.p-toc-page { font: 900 30pt/1 var(--p-font-sans); letter-spacing: -.06em; }
.p-toc-item:first-child .p-toc-page { color: var(--mag-accent); }
.p-toc-page { min-height: 30pt; }
.p-toc-link h3 { overflow-wrap: anywhere; font: 600 13pt/1.07 var(--p-font-serif); letter-spacing: -.035em; }
.p-toc-link p { font: 500 8pt/1.28 var(--p-font-sans); margin-top: 1mm; }
.p-piece-head { margin: 0 0 6mm; break-inside: avoid; }
.p-piece-title {
  font: 550 36pt/1 var(--p-font-serif); letter-spacing: -.05em;
  margin-top: 3mm; text-wrap: balance; overflow-wrap: anywhere;
}
.p-piece-deck { margin: 3mm 0; font: italic 400 13pt/1.2 var(--p-font-serif); }
.p-piece-meta { overflow-wrap: anywhere; border-top: .35mm solid; padding-top: 2mm; font-size: 7pt; letter-spacing: .06em; margin-top: 4mm; }
.p-feature[data-layout="type"] .p-piece-title, .p-feature[data-poster="true"] .p-piece-title {
  font: 900 42pt/.91 var(--p-font-sans); text-transform: uppercase; letter-spacing: -.05em;
}
.p-feature[data-layout="type"] .p-piece-title { color: var(--mag-accent); }
.p-feature[data-layout] .p-piece-title[data-long] { font-size: 25pt; line-height: 1.04; }
.p-reader-note {
  float: right; margin: 0 0 4mm 6mm; width: 32mm; padding: 2mm 0;
  border-block: .35mm solid; font: italic 550 11pt/1.18 var(--p-font-serif);
  break-inside: avoid; overflow-wrap: anywhere;
}
.p-reader-note b { display: block; margin-bottom: 2mm; }
.p-prose { font: 400 9.7pt/1.42 var(--p-font-serif); overflow-wrap: anywhere; orphans: 3; widows: 3; }
.p-prose p { margin: 0; }
.p-prose p + p { text-indent: 3.6mm; }
.p-prose > p:first-child::first-letter {
  float: left; font: 700 49pt/.84 var(--p-font-serif); color: var(--mag-accent); padding-right: 1.4mm;
}
.p-prose > p:last-child::after { content: " ◼"; color: var(--mag-accent); font-size: 6pt; }
.p-prose .p-subhead { font: 800 12pt/1.1 var(--p-font-sans); margin: 5mm 0 2mm; }
.p-prose .p-pullquote {
  clear: both; margin: 7mm 0; border-top: .35mm solid; padding: 4mm 2mm 0 10mm;
  break-inside: avoid; position: relative;
}
.p-pullquote p { font: italic 550 21pt/1.07 var(--p-font-serif); letter-spacing: -.035em; text-wrap: balance; }
.p-pullquote p::first-letter { color: var(--mag-accent); }
.p-prose blockquote {
  margin: 4mm 0;
  padding-left: 3.5mm;
  border-left: 0.5mm solid var(--mag-accent);
  font-style: italic;
  color: var(--mag-ink);
  break-inside: avoid;
}

.p-prose ul,
.p-prose ol {
  margin: 3mm 0 3.5mm;
  padding-left: 5mm;
}

.p-prose li {
  margin-bottom: 1.2mm;
}

.p-cite {
  font-family: var(--p-font-mono);
  font-size: 6pt;
  line-height: 0;
  color: var(--mag-accent);
  margin-left: 0.35mm;
  font-weight: 600;
}

.p-code {
  font-family: var(--p-font-mono);
  font-size: 7.8pt;
  background: rgba(27, 25, 22, 0.06);
  padding: 0.2mm 1mm;
}

.p-pre {
  margin: 3.5mm 0;
  padding: 2.5mm 3mm;
  border-left: 0.4mm solid var(--mag-rule);
  background: rgba(27, 25, 22, 0.04);
  font-family: var(--p-font-mono);
  font-size: 7pt;
  line-height: 1.4;
  white-space: pre-wrap;
  break-inside: avoid;
}

.p-rule {
  width: 12mm;
  border: 0;
  border-top: 0.35mm solid var(--mag-accent);
  margin: 5mm auto;
}

.p-inline-fig {
  margin: 4mm 0;
  break-inside: avoid;
  text-align: center;
}

.p-inline-fig img {
  max-width: 100%;
  max-height: 78mm;
  object-fit: contain;
}

.p-inline-fig figcaption {
  margin-top: 1.5mm;
  font-family: var(--p-font-sans);
  font-size: 6.8pt;
  color: var(--mag-ink-muted);
}

/* Vector Editorial Graphics (A5 Print Sizing) */
.mag-graphic {
  margin: 5.5mm 0 4.5mm;
  padding: 4mm 4.2mm 3.5mm;
  border-top: 0.55mm solid var(--mag-accent);
  border-bottom: 0.3mm solid var(--mag-rule);
  background: rgba(27, 25, 22, 0.025);
  break-inside: avoid;
}

.mag-graphic-head {
  margin-bottom: 3.2mm;
}

.mag-graphic-kicker {
  display: inline-flex;
  align-items: center;
  gap: 2mm;
  font-family: var(--p-font-sans);
  font-size: 6.2pt;
  font-weight: 600;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--mag-accent);
}

.mag-graphic-emblem {
  color: var(--mag-accent);
}

.mag-graphic-title {
  margin: 1.2mm 0 0;
  font-family: var(--p-font-serif);
  font-size: 10.6pt;
  line-height: 1.26;
  font-weight: 500;
  color: var(--mag-ink);
}

.mag-graphic-caption {
  margin-top: 2.8mm;
  padding-top: 2mm;
  border-top: 0.25mm solid var(--mag-rule);
  font-family: var(--p-font-sans);
  font-size: 6.6pt;
  line-height: 1.4;
  color: var(--mag-ink-muted);
}

.mag-g-metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 3mm;
  list-style: none;
  margin: 0;
  padding: 0;
}

.mag-g-metrics[data-cols="3"] {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.mag-g-metric-cell {
  display: flex;
  flex-direction: column;
  gap: 0.8mm;
  padding-top: 2mm;
  border-top: 0.25mm solid var(--mag-rule);
}

.mag-g-metric-value {
  font-family: var(--p-font-serif);
  font-size: 14pt;
  line-height: 1.1;
  font-weight: 500;
  color: var(--mag-accent);
}

.mag-g-metric-label {
  font-family: var(--p-font-sans);
  font-size: 6.8pt;
  font-weight: 600;
  color: var(--mag-ink);
}

.mag-g-metric-context {
  font-family: var(--p-font-sans);
  font-size: 6.4pt;
  line-height: 1.35;
  color: var(--mag-ink-muted);
}

.mag-g-timeline {
  list-style: none;
  margin: 0;
  padding: 0;
}

.mag-g-timeline-row {
  display: grid;
  grid-template-columns: 16mm 4.5mm minmax(0, 1fr);
  gap: 2mm;
  align-items: start;
  padding-bottom: 2.6mm;
}

.mag-g-timeline-row:last-child {
  padding-bottom: 0;
}

.mag-g-timeline-marker {
  font-family: var(--p-font-mono);
  font-size: 6.5pt;
  color: var(--mag-accent);
  text-align: right;
  padding-top: 0.4mm;
}

.mag-g-timeline-rail {
  position: relative;
  display: flex;
  justify-content: center;
  padding-top: 0.8mm;
  color: var(--mag-accent);
}

.mag-g-timeline-copy {
  display: flex;
  flex-direction: column;
  gap: 0.5mm;
}

.mag-g-timeline-label {
  font-family: var(--p-font-sans);
  font-size: 7.4pt;
  font-weight: 600;
  color: var(--mag-ink);
}

.mag-g-timeline-detail {
  font-family: var(--p-font-serif);
  font-size: 7.8pt;
  line-height: 1.38;
  color: var(--mag-ink-muted);
}

.mag-g-comparison {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--p-font-sans);
  font-size: 7pt;
  line-height: 1.38;
}

.mag-g-comparison th,
.mag-g-comparison td {
  padding: 1.8mm 2mm;
  text-align: left;
  vertical-align: top;
  border-bottom: 0.25mm solid var(--mag-rule);
}

.mag-g-comp-corner {
  width: 24%;
  font-size: 6pt;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--mag-ink-muted);
  padding-left: 0 !important;
}

.mag-g-comp-head {
  width: 38%;
  font-size: 6.4pt;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.mag-g-comp-head-accent {
  color: var(--mag-accent);
}

.mag-g-comp-dim {
  font-weight: 600;
  padding-left: 0 !important;
}

.mag-g-comp-cell {
  font-family: var(--p-font-serif);
  font-size: 7.6pt;
  color: var(--mag-ink-muted);
}

.mag-g-framework {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 2.5mm;
  list-style: none;
  margin: 0;
  padding: 0;
}

.mag-g-node {
  display: flex;
  flex-direction: column;
  gap: 0.8mm;
  padding: 2.4mm 2.6mm;
  border: 0.25mm solid var(--mag-rule);
  background: var(--mag-paper);
}

.mag-g-node-index {
  font-family: var(--p-font-mono);
  font-size: 6.2pt;
  color: var(--mag-accent);
}

.mag-g-node-label {
  font-family: var(--p-font-sans);
  font-size: 7.4pt;
  font-weight: 600;
  color: var(--mag-ink);
}

.mag-g-node-detail {
  font-family: var(--p-font-serif);
  font-size: 7.6pt;
  line-height: 1.36;
  color: var(--mag-ink-muted);
}

.mag-g-flow {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.mag-g-flow-item {
  display: flex;
  flex-direction: column;
}

.mag-g-flow-step {
  display: grid;
  grid-template-columns: 6mm minmax(0, 1fr);
  gap: 2mm;
  align-items: baseline;
  padding: 2mm 2.4mm;
  border: 0.25mm solid var(--mag-rule);
  background: var(--mag-paper);
}

.mag-g-flow-copy {
  display: flex;
  flex-direction: column;
  gap: 0.6mm;
}

.mag-g-flow-connector {
  display: inline-flex;
  align-items: center;
  gap: 2mm;
  padding: 0.8mm 0 0.8mm 3.5mm;
  color: var(--mag-accent);
}

.mag-g-flow-arrow {
  display: block;
  flex-shrink: 0;
}

.mag-g-flow-edge {
  font-family: var(--p-font-mono);
  font-size: 6pt;
  color: var(--mag-ink-muted);
}

/* End-of-piece Citations */
.p-endnotes {
  margin-top: 5.5mm;
  padding-top: 3mm;
  border-top: 0.3mm solid var(--mag-rule);
}

.p-endnotes-rubric {
  margin: 0 0 2mm;
  font-family: var(--p-font-sans);
  font-size: 6.2pt;
  font-weight: 600;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--mag-ink-muted);
}

.p-endnotes-list {
  list-style: none;
  margin: 0;
  padding: 0;
  columns: 2;
  column-gap: 4mm;
  font-family: var(--p-font-sans);
  font-size: 6.6pt;
  line-height: 1.38;
  color: var(--mag-ink-muted);
}

.p-endnotes-list li {
  display: flex;
  gap: 1.4mm;
  margin-bottom: 1.2mm;
  break-inside: avoid;
}

.p-note-num {
  font-family: var(--p-font-mono);
  font-size: 6pt;
  font-weight: 600;
  color: var(--mag-accent);
  min-width: 3mm;
}

.p-note-host {
  opacity: 0.78;
}

/* Dispatches Spread (Condensed Short Readings) */

.p-section-opener {
  padding-bottom: 4mm;
  margin-bottom: 5mm;
  border-bottom: 0.45mm solid var(--mag-accent);
}

.p-section-intro {
  margin: 2mm 0 0;
  font-family: var(--p-font-serif);
  font-size: 8.8pt;
  font-style: italic;
  color: var(--mag-ink-muted);
}

.p-dispatch-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.p-dispatch-card {
  padding: 3.5mm 0;
  border-bottom: 0.25mm solid var(--mag-rule);
  break-inside: avoid;
}

.p-dispatch-card:last-child {
  border-bottom: 0;
}

.p-dispatch-meta {
  margin: 1mm 0 0;
  font-family: var(--p-font-sans);
  font-size: 6.6pt;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--mag-accent);
}

.p-dispatch-deck {
  margin: 2mm 0 0;
  font-family: var(--p-font-serif);
  font-size: 8.8pt;
  line-height: 1.46;
  color: #2b2722;
}

/* Marginalia */

.p-marg-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.p-marg-item {
  padding: 3.8mm 0;
  border-bottom: 0.25mm solid var(--mag-rule);
  break-inside: avoid;
}

.p-marg-item:last-child {
  border-bottom: 0;
}

.p-marg-note {
  margin: 2mm 0 0;
  padding-left: 3mm;
  border-left: 0.45mm solid var(--mag-accent);
  font-family: var(--p-font-serif);
  font-size: 8.5pt;
  font-style: italic;
  color: var(--mag-ink-muted);
}

.p-marg-source {
  margin: 2mm 0 0;
  font-family: var(--p-font-sans);
  font-size: 6.8pt;
  color: var(--mag-ink-muted);
}

/* Closing Questions & Weekend Notes */

.p-question-list {
  list-style: none;
  margin: 4mm 0 0;
  padding: 0;
}

.p-question-item {
  margin-bottom: 5mm;
  break-inside: avoid;
}

.p-question-num {
  font-family: var(--p-font-mono);
  font-size: 7pt;
  color: var(--mag-accent);
  margin-bottom: 1mm;
}

.p-question-text {
  margin: 0 0 3mm;
  font-family: var(--p-font-serif);
  font-size: 10pt;
  line-height: 1.38;
  font-weight: 500;
}

.p-question-lines {
  display: flex;
  flex-direction: column;
  gap: 5.8mm;
  padding-top: 1.5mm;
}

.p-note-line {
  display: block;
  width: 100%;
  height: 0.25mm;
  border-bottom: 0.25mm dotted rgba(27, 25, 22, 0.28);
}

/* Personal Colophon & QR Code */
.p-colophon-page {
  padding-top: 35mm;
}

.p-colophon-box {
  padding-top: 6mm;
  border-top: 0.45mm solid var(--mag-accent);
}

.p-colophon-wordmark {
  margin: 0;
  font-family: var(--p-font-serif);
  font-size: 15pt;
  font-weight: 500;
}

.p-colophon-copy {
  margin: 2.5mm 0 0;
  font-family: var(--p-font-sans);
  font-size: 7.2pt;
  line-height: 1.65;
  color: var(--mag-ink-muted);
}

.p-colophon-qr-row {
  display: flex;
  align-items: center;
  gap: 4.5mm;
  margin-top: 6mm;
  padding-top: 4.5mm;
  border-top: 0.25mm solid var(--mag-rule);
}

.p-colophon-qr {
  width: 19mm;
  height: 19mm;
  flex-shrink: 0;
}

.p-colophon-qr svg {
  width: 100%;
  height: 100%;
  display: block;
}

.p-colophon-qr-caption {
  font-family: var(--p-font-sans);
  font-size: 6.8pt;
  line-height: 1.48;
  color: var(--mag-ink-muted);
}

.p-colophon-qr-url {
  display: block;
  margin-top: 1mm;
  font-family: var(--p-font-mono);
  font-size: 6.2pt;
  color: var(--mag-ink);
  word-break: break-all;
}
/* Outside the measured text flow. Fixed pages sit over the sheet, bleed included. */
.pagedjs_sheet { background: var(--mag-paper); }
.p-ink-page {
  position: absolute; inset: 0; overflow: hidden;
  color: var(--mag-ink); background: var(--mag-paper);
}
.p-opening, .p-notes-page, .p-keep, .p-title-page, .p-poster {
  padding: calc(13mm + var(--bleed));
}
.p-opening, .p-keep, .p-title-page { display: flex; flex-direction: column; justify-content: space-between; }
.p-opening { justify-content: flex-start; }
.p-opening h2 { height: 52mm; margin: 8mm 0; font-size: 64pt; }
.p-letter {
  font: 400 11pt/1.3 var(--p-font-serif); margin-left: 13mm; width: 97mm;
  max-height: 99mm; overflow-wrap: anywhere;
}
.p-letter p + p { margin-top: 2mm; }
.p-letter footer { font-style: italic; font-weight: 580; margin-top: 4mm; }
.p-opening figure {
  position: absolute; bottom: calc(7mm + var(--bleed)); right: calc(9mm + var(--bleed));
  width: 20mm; height: 20mm; border-radius: 50%; overflow: hidden;
}
.p-opening strong { color: var(--mag-accent); }

.p-plate-page { background: var(--night); }
.p-plate-page:not([data-half]) .p-plate-img { object-position: 78% 50%; }
.p-plate-page[data-half] .p-plate-img {
  width: calc(2 * var(--trim) + 2 * var(--bleed)); max-width: none;
}
.p-plate-page[data-half="right"] .p-plate-img { left: auto; right: 0; }
.p-plate-page[data-half] { color: var(--cream); }
.p-plate-page[data-half]::after {
  content: ""; position: absolute; inset: 0;
  background: linear-gradient(to bottom, rgb(6 10 18 / .59), rgb(6 10 18 / .24) 55%, transparent 76%);
}
.p-title-page { background: var(--night); color: var(--cream); }
.p-ink-page .p-piece-head {
  position: absolute; top: calc(13mm + var(--bleed)); left: calc(12mm + var(--bleed));
  right: calc(15mm + var(--bleed)); z-index: 1;
}
.p-ink-page .p-piece-title {
  font: 500 106pt/.87 var(--p-font-serif); letter-spacing: -.06em; margin: 9mm 0;
  max-height: 109mm; overflow-wrap: normal;
}
.p-ink-page .p-piece-title em { display: block; font-weight: 400; }
.p-ink-page .p-piece-title strong { display: block; font-weight: inherit; }
.p-plate-page .p-piece-title strong { padding-left: 6mm; }
.p-ink-page .p-piece-title[data-fit] { overflow-wrap: normal; }
[data-fit].p-wrap, [data-fit].p-wrap * { overflow-wrap: anywhere !important; }
.p-ink-page .p-piece-head .p-kicker { color: inherit; }
.p-ink-page .p-piece-meta { border: 0; margin-top: 6mm; }
.p-ink-page .p-piece-meta::before { content: ""; display: block; width: 25mm; border-top: 1mm solid var(--mag-accent); margin-bottom: 5mm; }
.p-ink-page .p-piece-deck { font: italic 400 17pt/1.1 var(--p-font-serif); letter-spacing: -.02em; max-height: 41mm; }
.p-title-page .p-piece-title { max-height: 90mm; }
.p-plate-page > .p-piece-deck {
  position: absolute; right: calc(12mm + var(--bleed)); top: calc(11mm + var(--bleed));
  text-align: right; z-index: 1; width: 102mm; font-size: 24pt; max-height: 48mm;
  text-wrap: balance; overflow-wrap: anywhere;
}
.p-poster .p-piece-head { position: static; margin-bottom: 5mm; }
.p-poster .p-piece-title {
  font: 900 106pt/.82 var(--p-font-sans); transform: rotate(-4deg); margin: 6mm 0 8mm;
  max-height: 78mm; text-transform: uppercase; letter-spacing: -.05em;
}
.p-poster .p-piece-title small { font-size: .32em; line-height: 1.15; display: block; letter-spacing: -.03em; }
.p-poster .p-piece-title em { font: inherit; color: var(--mag-accent); }
.p-poster .p-piece-title strong { text-align: right; }
.p-poster .p-piece-title:has(small) { max-height: 88mm; }
.p-poster .p-piece-meta { border-top: .5mm solid; }
.p-poster .p-piece-meta::before { display: none; }
.p-poster .p-prose { columns: 2; column-gap: 5mm; }
.p-poster .p-prose > p:first-child::first-letter { float: none; font: inherit; color: inherit; padding: 0; }
.p-keep { background: var(--mag-accent); color: var(--cream); }
.p-keep .p-kicker { color: inherit; }
.p-keep blockquote { max-height: 120mm; font: 500 37pt/1.05 var(--p-font-serif); letter-spacing: -.045em; overflow-wrap: anywhere; }
.p-keep footer { font: 650 9pt/1.35 var(--p-font-sans); overflow-wrap: anywhere; }
.p-keep footer p { margin: 0 0 3mm; font: italic 400 13pt/1.2 var(--p-font-serif); }
.p-inside-back { background: var(--night); display: grid; place-items: center; color: var(--cream); font: italic 500 138pt/1 var(--p-font-serif); }
.p-inside-back img { position: absolute; width: 100%; height: 100%; object-fit: cover; object-position: 70% 70%; transform: scale(2.25); transform-origin: 60% 80%; }
.p-notes-ruled { margin-top: 9mm; height: 163mm; background: repeating-linear-gradient(transparent 0 8.05mm, var(--mag-rule) 8.05mm 8.45mm); }
.p-questions-page .p-question-text { font: italic 500 16pt/1.13 var(--p-font-serif); }
.p-question-item:only-child .p-question-lines { height: 89mm; gap: 7mm; }
.p-marg-quote { font: 500 15pt/1.18 var(--p-font-serif); }
.p-dispatch-head { font: 750 16pt/1.05 var(--p-font-sans); letter-spacing: -.03em; }
.p-marg-item, .p-dispatch-card, .p-question-item { overflow-wrap: anywhere; }
.p-marg-item[data-long] { break-inside: auto; }
.p-folio {
  position: absolute; inset: calc(8mm + var(--bleed)) calc(13mm + var(--bleed)) auto;
  display: flex; justify-content: space-between; gap: 5mm;
  border-bottom: .23mm solid; padding-bottom: 2mm; text-transform: uppercase;
  font: 800 7pt/1.2 var(--p-font-sans); letter-spacing: .12em;
}
.p-folio b { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.p-folio strong { position: absolute; top: 191mm; font-size: 10pt; }
.pagedjs_right_page .p-folio strong { right: 0; }
[data-fit] { overflow-wrap: anywhere; }
`
  );
}

export function paginationStyles(options: PrintDocumentOptions) {
  const { width, height } = A5_TRIM_MM;
  const bleed = options.bleed ? PRINT_BLEED_MM : 0;
  return `
@page {
  size: ${width}mm ${height}mm;
  ${bleed ? `bleed: ${bleed}mm;` : ""}
  marks: ${bleed && options.cropMarks ? "crop" : "none"};
  margin: 20mm 14mm 19mm;
}
@page :left { margin-right: 16mm; margin-left: 12mm; }
@page :right { margin-left: 16mm; margin-right: 12mm; }

.p-break { break-before: page; }
.p-left { break-before: left; }
.p-subhead { break-after: avoid; }
`;
}

export function printPreviewStyles(options: PrintDocumentOptions) {
  const spreads = options.spreadMode !== "single";
  const scale = Math.min(2, Math.max(0.25, options.previewZoom ?? 0.92));
  return `
@media screen {
  body { background: #1c1b19; }
  #queue-print-host {
    width: max-content; min-width: 100%; padding: 28px 24px 72px;
    display: grid; justify-items: center;
  }
  .queue-paged-settled .p-cover-wrap { zoom: ${scale}; }
  .queue-paged-settled .pagedjs_pages {
    display: grid; grid-template-columns: repeat(${spreads ? 2 : 1}, max-content);
    row-gap: 30px;
  }
  .queue-paged-settled .pagedjs_page {
    width: calc(var(--pagedjs-width) * ${scale}) !important;
    height: calc(var(--pagedjs-height) * ${scale}) !important;
    box-shadow: 0 12px 30px rgb(0 0 0 / .32);
    overflow: hidden;
  }
  .queue-paged-settled .pagedjs_sheet { transform-origin: top left; transform: scale(${scale}); }
  ${
    spreads
      ? `
  .queue-paged-settled .pagedjs_page:first-child { grid-column: 2; }
  .queue-paged-settled .pagedjs_left_page { margin-right: calc(-1 * var(--bleed) * ${scale}); }
  .queue-paged-settled .pagedjs_right_page { margin-left: calc(-1 * var(--bleed) * ${scale}); }
  .queue-paged-settled .pagedjs_left_page .pagedjs_sheet { clip-path: inset(0 var(--bleed) 0 0); }
  .queue-paged-settled .pagedjs_right_page .pagedjs_sheet { clip-path: inset(0 0 0 var(--bleed)); }
  `
      : ""
  }
}
`;
}
