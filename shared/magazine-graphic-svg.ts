import type { EditorialGraphic } from "./magazine-graphics";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function graphicKindLabel(kind: EditorialGraphic["kind"]): string {
  switch (kind) {
    case "comparison":
      return "Fault Lines";
    case "timeline":
      return "Chronology";
    case "metrics":
      return "By the Numbers";
    case "framework":
      return "Architecture";
    case "flow":
      return "Mechanism";
  }
}

function graphicEmblemSvg(kind: EditorialGraphic["kind"]): string {
  switch (kind) {
    case "comparison":
      return `<svg class="mag-graphic-emblem" viewBox="0 0 28 14" width="28" height="14" aria-hidden="true">
        <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.25" />
        <circle cx="21" cy="7" r="4.5" fill="currentColor" />
        <line x1="11.5" y1="7" x2="16.5" y2="7" stroke="currentColor" stroke-width="1.1" />
      </svg>`;
    case "timeline":
      return `<svg class="mag-graphic-emblem" viewBox="0 0 32 14" width="32" height="14" aria-hidden="true">
        <line x1="3" y1="7" x2="29" y2="7" stroke="currentColor" stroke-width="1.1" />
        <circle cx="5" cy="7" r="2.2" fill="currentColor" />
        <circle cx="16" cy="7" r="3.2" fill="none" stroke="currentColor" stroke-width="1.3" />
        <circle cx="27" cy="7" r="2.2" fill="currentColor" />
      </svg>`;
    case "metrics":
      return `<svg class="mag-graphic-emblem" viewBox="0 0 24 14" width="24" height="14" aria-hidden="true">
        <rect x="2" y="7" width="4" height="5" fill="currentColor" opacity="0.45" />
        <rect x="9.5" y="4" width="4" height="8" fill="currentColor" opacity="0.72" />
        <rect x="17" y="1.5" width="4" height="10.5" fill="currentColor" />
      </svg>`;
    case "framework":
      return `<svg class="mag-graphic-emblem" viewBox="0 0 24 14" width="24" height="14" aria-hidden="true">
        <rect x="2" y="2" width="7" height="4.2" fill="none" stroke="currentColor" stroke-width="1.1" />
        <rect x="15" y="2" width="7" height="4.2" fill="currentColor" />
        <rect x="8.5" y="8.2" width="7" height="4.2" fill="none" stroke="currentColor" stroke-width="1.1" />
        <line x1="9" y1="4.1" x2="15" y2="4.1" stroke="currentColor" stroke-width="1" />
      </svg>`;
    case "flow":
      return `<svg class="mag-graphic-emblem" viewBox="0 0 32 14" width="32" height="14" aria-hidden="true">
        <rect x="1.5" y="3.5" width="6.5" height="7" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.1" />
        <line x1="8" y1="7" x2="12.5" y2="7" stroke="currentColor" stroke-width="1.1" />
        <polyline points="10.8,5.2 12.6,7 10.8,8.8" fill="none" stroke="currentColor" stroke-width="1.1" />
        <rect x="13" y="3.5" width="6.5" height="7" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.1" />
        <line x1="19.5" y1="7" x2="24" y2="7" stroke="currentColor" stroke-width="1.1" />
        <polyline points="22.3,5.2 24.1,7 22.3,8.8" fill="none" stroke="currentColor" stroke-width="1.1" />
        <rect x="24.5" y="3.5" width="6" height="7" rx="1.2" fill="currentColor" />
      </svg>`;
  }
}

/**
 * Renders an EditorialGraphic into pure semantic HTML + inline vector SVG.
 * Shared between the Print Edition HTML builder and Digital inspection so both
 * mediums display identical vector diagrams styled with the issue's accent palette.
 */
export function renderEditorialGraphicHtml(graphic: EditorialGraphic): string {
  const kicker = graphicKindLabel(graphic.kind);
  const emblem = graphicEmblemSvg(graphic.kind);
  const captionHtml = graphic.caption
    ? `<figcaption class="mag-graphic-caption">${escapeHtml(graphic.caption)}</figcaption>`
    : "";

  let body = "";
  if (graphic.kind === "metrics") {
    const count = Math.min(4, Math.max(2, graphic.items.length));
    const itemsHtml = graphic.items
      .map(
        (item) => `<li class="mag-g-metric-cell">
          <strong class="mag-g-metric-value">${escapeHtml(item.value)}</strong>
          <span class="mag-g-metric-label">${escapeHtml(item.label)}</span>
          ${item.context ? `<span class="mag-g-metric-context">${escapeHtml(item.context)}</span>` : ""}
        </li>`,
      )
      .join("");
    body = `<ol class="mag-g-metrics" data-cols="${count}">${itemsHtml}</ol>`;
  } else if (graphic.kind === "timeline") {
    const eventsHtml = graphic.events
      .map(
        (event, idx) => `<li class="mag-g-timeline-row">
          <span class="mag-g-timeline-marker">${escapeHtml(event.marker)}</span>
          <span class="mag-g-timeline-rail" aria-hidden="true">
            <svg viewBox="0 0 12 12" width="10" height="10" class="mag-g-timeline-dot">
              <circle cx="6" cy="6" r="4" fill="${idx === graphic.events.length - 1 ? "currentColor" : "var(--g-paper, var(--mag-paper, #f6f3ee))"}" stroke="currentColor" stroke-width="1.8" />
            </svg>
          </span>
          <span class="mag-g-timeline-copy">
            <strong class="mag-g-timeline-label">${escapeHtml(event.label)}</strong>
            <span class="mag-g-timeline-detail">${escapeHtml(event.detail)}</span>
          </span>
        </li>`,
      )
      .join("");
    body = `<ol class="mag-g-timeline">${eventsHtml}</ol>`;
  } else if (graphic.kind === "comparison") {
    const rowsHtml = graphic.rows
      .map(
        (row) => `<tr class="mag-g-comp-row">
          <th scope="row" class="mag-g-comp-dim">${escapeHtml(row.dimension)}</th>
          <td class="mag-g-comp-cell">${escapeHtml(row.left)}</td>
          <td class="mag-g-comp-cell">${escapeHtml(row.right)}</td>
        </tr>`,
      )
      .join("");
    body = `<table class="mag-g-comparison">
      <thead>
        <tr>
          <th scope="col" class="mag-g-comp-corner">Axis</th>
          <th scope="col" class="mag-g-comp-head">${escapeHtml(graphic.leftLabel)}</th>
          <th scope="col" class="mag-g-comp-head mag-g-comp-head-accent">${escapeHtml(graphic.rightLabel)}</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>`;
  } else if (graphic.kind === "framework") {
    const cols = graphic.nodes.length === 4 ? 2 : graphic.nodes.length;
    const nodesHtml = graphic.nodes
      .map(
        (node, idx) => `<li class="mag-g-node">
          <span class="mag-g-node-index">${String(idx + 1).padStart(2, "0")}</span>
          <strong class="mag-g-node-label">${escapeHtml(node.label)}</strong>
          <span class="mag-g-node-detail">${escapeHtml(node.detail)}</span>
        </li>`,
      )
      .join("");
    body = `<ol class="mag-g-framework" data-cols="${cols}">${nodesHtml}</ol>`;
  } else {
    const stepsHtml = graphic.steps
      .map((step, idx) => {
        const isLast = idx === graphic.steps.length - 1;
        const connector = isLast
          ? ""
          : `<span class="mag-g-flow-connector" aria-hidden="true">
              <svg viewBox="0 0 12 20" width="12" height="20" class="mag-g-flow-arrow">
                <line x1="6" y1="0" x2="6" y2="16" stroke="currentColor" stroke-width="1.25" />
                <polyline points="2.5,12.5 6,16.5 9.5,12.5" fill="none" stroke="currentColor" stroke-width="1.25" />
              </svg>
              ${step.arrowLabel ? `<span class="mag-g-flow-edge">${escapeHtml(step.arrowLabel)}</span>` : ""}
            </span>`;
        return `<li class="mag-g-flow-item">
          <div class="mag-g-flow-step">
            <span class="mag-g-node-index">${String(idx + 1).padStart(2, "0")}</span>
            <span class="mag-g-flow-copy">
              <strong class="mag-g-node-label">${escapeHtml(step.stage)}</strong>
              <span class="mag-g-node-detail">${escapeHtml(step.detail)}</span>
            </span>
          </div>
          ${connector}
        </li>`;
      })
      .join("");
    body = `<ol class="mag-g-flow">${stepsHtml}</ol>`;
  }

  return `<figure class="mag-graphic" data-graphic-kind="${graphic.kind}">
    <header class="mag-graphic-head">
      <span class="mag-graphic-kicker">${emblem}<span>${escapeHtml(kicker)}</span></span>
      <h3 class="mag-graphic-title">${escapeHtml(graphic.title)}</h3>
    </header>
    ${body}
    ${captionHtml}
  </figure>`;
}
