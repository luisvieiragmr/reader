"use client";

import { memo, useMemo, useState } from "react";
import { ArticleMarkdown } from "@/components/article-markdown";
import { MagazineGraphic } from "@/components/magazine-graphic";
import {
  cleanMarkdownText,
  htmlToMarkdown,
  isHtmlBody,
} from "@/lib/html-to-markdown";
import {
  splitBriefMarkdownWithVisuals,
  type BriefAccent,
  type BriefExplainerResolved,
} from "../../shared/brief-illustrations";
import { formatBriefParagraphs } from "../../shared/research-article";

function PlateEmblem() {
  return (
    <svg
      className="mag-graphic-emblem"
      viewBox="0 0 24 14"
      width="24"
      height="14"
      aria-hidden="true"
    >
      <rect
        x="1.5"
        y="1.5"
        width="21"
        height="11"
        rx="1.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.15"
      />
      <circle cx="8" cy="6.2" r="1.8" fill="currentColor" />
      <polyline
        points="4.5,11 10.5,6.5 14.5,9 17.5,6.2 21,11"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.1"
      />
    </svg>
  );
}

export function BriefIntroIllustration({
  imageUrl,
  alt,
  title,
  accent = "slate",
}: {
  imageUrl: string;
  alt?: string;
  title: string;
  accent?: BriefAccent;
}) {
  const [failedSrc, setFailedSrc] = useState<string>();
  if (!imageUrl || failedSrc === imageUrl) {
    return null;
  }

  return (
    <figure className="brief-intro-art" data-brief-accent={accent}>
      {/* Convex Storage signed artwork URL */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={imageUrl}
        alt={alt || title}
        loading="eager"
        decoding="async"
        onError={() => setFailedSrc(imageUrl)}
        className="brief-plate-img"
      />
    </figure>
  );
}

function BriefExplainerPlate({
  visual,
  accent = "slate",
}: {
  visual: Extract<BriefExplainerResolved, { kind: "plate" }>;
  accent?: BriefAccent;
}) {
  const [failedSrc, setFailedSrc] = useState<string>();
  if (!visual.imageUrl || failedSrc === visual.imageUrl) {
    return null;
  }

  return (
    <figure
      className="brief-visual-slot brief-explainer-plate"
      data-brief-accent={accent}
      data-highlight-ignore="true"
    >
      <header className="mag-graphic-head">
        <span className="mag-graphic-kicker">
          <PlateEmblem />
          <span>Visual Explainer</span>
        </span>
        <h3 className="mag-graphic-title">{visual.title}</h3>
      </header>
      <span className="brief-plate-frame">
        {/* Convex Storage signed artwork URL */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={visual.imageUrl}
          alt={visual.alt || visual.title}
          loading="lazy"
          decoding="async"
          onError={() => setFailedSrc(visual.imageUrl)}
          className="brief-plate-img"
        />
      </span>
      {visual.caption ? (
        <figcaption className="mag-graphic-caption">
          {visual.caption}
        </figcaption>
      ) : null}
    </figure>
  );
}

export function BriefExplainerFigure({
  visual,
  accent = "slate",
}: {
  visual: BriefExplainerResolved;
  accent?: BriefAccent;
}) {
  if (visual.kind === "plate") {
    return <BriefExplainerPlate visual={visual} accent={accent} />;
  }

  return (
    <section
      className="brief-visual-slot"
      data-brief-accent={accent}
      data-highlight-ignore="true"
    >
      <MagazineGraphic graphic={visual.graphic} ignoreHighlights />
    </section>
  );
}

export const BriefArticleBody = memo(function BriefArticleBody({
  body,
  visuals,
  accent = "slate",
}: {
  body: string;
  visuals?: readonly BriefExplainerResolved[];
  accent?: BriefAccent;
}) {
  const segments = useMemo(() => {
    if (!visuals || visuals.length === 0) {
      return null;
    }
    const normalized = isHtmlBody(body)
      ? htmlToMarkdown(body)
      : cleanMarkdownText(body);
    const formatted = formatBriefParagraphs(normalized);
    return splitBriefMarkdownWithVisuals(formatted, visuals);
  }, [body, visuals]);

  if (!segments) {
    return <ArticleMarkdown body={body} formatBrief />;
  }

  return (
    <>
      {segments.map((segment, idx) =>
        segment.kind === "markdown" ? (
          <section key={`md-${idx}`} className="article-body">
            <ArticleMarkdown body={segment.markdown} formatBrief={false} />
          </section>
        ) : (
          <BriefExplainerFigure
            key={`vis-${idx}-${segment.visual.afterHeading}`}
            visual={segment.visual}
            accent={accent}
          />
        ),
      )}
    </>
  );
});
