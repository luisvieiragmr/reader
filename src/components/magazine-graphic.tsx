"use client";

import type { EditorialGraphic } from "../../shared/magazine-graphics";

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

function GraphicEmblem({ kind }: { kind: EditorialGraphic["kind"] }) {
  switch (kind) {
    case "comparison":
      return (
        <svg
          className="mag-graphic-emblem"
          viewBox="0 0 28 14"
          width="28"
          height="14"
          aria-hidden="true"
        >
          <circle
            cx="7"
            cy="7"
            r="4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.25"
          />
          <circle cx="21" cy="7" r="4.5" fill="currentColor" />
          <line
            x1="11.5"
            y1="7"
            x2="16.5"
            y2="7"
            stroke="currentColor"
            strokeWidth="1.1"
          />
        </svg>
      );
    case "timeline":
      return (
        <svg
          className="mag-graphic-emblem"
          viewBox="0 0 32 14"
          width="32"
          height="14"
          aria-hidden="true"
        >
          <line
            x1="3"
            y1="7"
            x2="29"
            y2="7"
            stroke="currentColor"
            strokeWidth="1.1"
          />
          <circle cx="5" cy="7" r="2.2" fill="currentColor" />
          <circle
            cx="16"
            cy="7"
            r="3.2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
          />
          <circle cx="27" cy="7" r="2.2" fill="currentColor" />
        </svg>
      );
    case "metrics":
      return (
        <svg
          className="mag-graphic-emblem"
          viewBox="0 0 24 14"
          width="24"
          height="14"
          aria-hidden="true"
        >
          <rect x="2" y="7" width="4" height="5" fill="currentColor" opacity="0.45" />
          <rect x="9.5" y="4" width="4" height="8" fill="currentColor" opacity="0.72" />
          <rect x="17" y="1.5" width="4" height="10.5" fill="currentColor" />
        </svg>
      );
    case "framework":
      return (
        <svg
          className="mag-graphic-emblem"
          viewBox="0 0 24 14"
          width="24"
          height="14"
          aria-hidden="true"
        >
          <rect
            x="2"
            y="2"
            width="7"
            height="4.2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.1"
          />
          <rect x="15" y="2" width="7" height="4.2" fill="currentColor" />
          <rect
            x="8.5"
            y="8.2"
            width="7"
            height="4.2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.1"
          />
          <line
            x1="9"
            y1="4.1"
            x2="15"
            y2="4.1"
            stroke="currentColor"
            strokeWidth="1"
          />
        </svg>
      );
    case "flow":
      return (
        <svg
          className="mag-graphic-emblem"
          viewBox="0 0 32 14"
          width="32"
          height="14"
          aria-hidden="true"
        >
          <rect
            x="1.5"
            y="3.5"
            width="6.5"
            height="7"
            rx="1.2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.1"
          />
          <line
            x1="8"
            y1="7"
            x2="12.5"
            y2="7"
            stroke="currentColor"
            strokeWidth="1.1"
          />
          <polyline
            points="10.8,5.2 12.6,7 10.8,8.8"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.1"
          />
          <rect
            x="13"
            y="3.5"
            width="6.5"
            height="7"
            rx="1.2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.1"
          />
          <line
            x1="19.5"
            y1="7"
            x2="24"
            y2="7"
            stroke="currentColor"
            strokeWidth="1.1"
          />
          <polyline
            points="22.3,5.2 24.1,7 22.3,8.8"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.1"
          />
          <rect
            x="24.5"
            y="3.5"
            width="6"
            height="7"
            rx="1.2"
            fill="currentColor"
          />
        </svg>
      );
  }
}

export function MagazineGraphic({
  graphic,
  ignoreHighlights = false,
}: {
  graphic: EditorialGraphic;
  ignoreHighlights?: boolean;
}) {
  return (
    <figure
      className="mag-graphic"
      data-graphic-kind={graphic.kind}
      data-highlight-ignore={ignoreHighlights ? "true" : undefined}
    >
      <header className="mag-graphic-head">
        <span className="mag-graphic-kicker">
          <GraphicEmblem kind={graphic.kind} />
          <span>{graphicKindLabel(graphic.kind)}</span>
        </span>
        <h3 className="mag-graphic-title">{graphic.title}</h3>
      </header>

      {graphic.kind === "metrics" ? (
        <ol
          className="mag-g-metrics"
          data-cols={Math.min(4, Math.max(2, graphic.items.length))}
        >
          {graphic.items.map((item, idx) => (
            <li key={`${item.label}-${idx}`} className="mag-g-metric-cell">
              <strong className="mag-g-metric-value">{item.value}</strong>
              <span className="mag-g-metric-label">{item.label}</span>
              {item.context ? (
                <span className="mag-g-metric-context">{item.context}</span>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}

      {graphic.kind === "timeline" ? (
        <ol className="mag-g-timeline">
          {graphic.events.map((event, idx) => (
            <li key={`${event.marker}-${idx}`} className="mag-g-timeline-row">
              <span className="mag-g-timeline-marker">{event.marker}</span>
              <span className="mag-g-timeline-rail" aria-hidden="true">
                <svg
                  viewBox="0 0 12 12"
                  width="10"
                  height="10"
                  className="mag-g-timeline-dot"
                >
                  <circle
                    cx="6"
                    cy="6"
                    r="4"
                    fill={
                      idx === graphic.events.length - 1
                        ? "currentColor"
                        : "var(--g-paper, var(--background, #f6f3ee))"
                    }
                    stroke="currentColor"
                    strokeWidth="1.8"
                  />
                </svg>
              </span>
              <span className="mag-g-timeline-copy">
                <strong className="mag-g-timeline-label">{event.label}</strong>
                <span className="mag-g-timeline-detail">{event.detail}</span>
              </span>
            </li>
          ))}
        </ol>
      ) : null}

      {graphic.kind === "comparison" ? (
        <table className="mag-g-comparison">
          <thead>
            <tr>
              <th scope="col" className="mag-g-comp-corner">
                Axis
              </th>
              <th scope="col" className="mag-g-comp-head">
                {graphic.leftLabel}
              </th>
              <th scope="col" className="mag-g-comp-head mag-g-comp-head-accent">
                {graphic.rightLabel}
              </th>
            </tr>
          </thead>
          <tbody>
            {graphic.rows.map((row, idx) => (
              <tr key={`${row.dimension}-${idx}`} className="mag-g-comp-row">
                <th scope="row" className="mag-g-comp-dim">
                  {row.dimension}
                </th>
                <td className="mag-g-comp-cell">{row.left}</td>
                <td className="mag-g-comp-cell">{row.right}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      {graphic.kind === "framework" ? (
        <ol
          className="mag-g-framework"
          data-cols={graphic.nodes.length === 4 ? 2 : graphic.nodes.length}
        >
          {graphic.nodes.map((node, idx) => (
            <li key={`${node.label}-${idx}`} className="mag-g-node">
              <span className="mag-g-node-index">
                {String(idx + 1).padStart(2, "0")}
              </span>
              <strong className="mag-g-node-label">{node.label}</strong>
              <span className="mag-g-node-detail">{node.detail}</span>
            </li>
          ))}
        </ol>
      ) : null}

      {graphic.kind === "flow" ? (
        <ol className="mag-g-flow">
          {graphic.steps.map((step, idx) => {
            const isLast = idx === graphic.steps.length - 1;
            return (
              <li key={`${step.stage}-${idx}`} className="mag-g-flow-item">
                <span className="mag-g-flow-step">
                  <span className="mag-g-node-index">
                    {String(idx + 1).padStart(2, "0")}
                  </span>
                  <span className="mag-g-flow-copy">
                    <strong className="mag-g-node-label">{step.stage}</strong>
                    <span className="mag-g-node-detail">{step.detail}</span>
                  </span>
                </span>
                {!isLast ? (
                  <span className="mag-g-flow-connector" aria-hidden="true">
                    <svg
                      viewBox="0 0 12 20"
                      width="12"
                      height="20"
                      className="mag-g-flow-arrow"
                    >
                      <line
                        x1="6"
                        y1="0"
                        x2="6"
                        y2="16"
                        stroke="currentColor"
                        strokeWidth="1.25"
                      />
                      <polyline
                        points="2.5,12.5 6,16.5 9.5,12.5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.25"
                      />
                    </svg>
                    {step.arrowLabel ? (
                      <span className="mag-g-flow-edge">{step.arrowLabel}</span>
                    ) : null}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : null}

      {graphic.caption ? (
        <figcaption className="mag-graphic-caption">{graphic.caption}</figcaption>
      ) : null}
    </figure>
  );
}
