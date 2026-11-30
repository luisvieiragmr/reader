"use client";

import { memo, useMemo, useState, type ComponentProps } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cleanMarkdownText, htmlToMarkdown, isHtmlBody } from "@/lib/html-to-markdown";
import { imageSlot, resizedImage } from "@/lib/resized-image";

const remarkPlugins = [remarkGfm];

function allowedHref(href?: string): string | null {
  if (!href) {
    return null;
  }
  const trimmed = href.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "mailto:"
    ) {
      return trimmed;
    }
  } catch {
    return null;
  }
  return null;
}

function isSvgUrl(url: string): boolean {
  try {
    return new URL(url).pathname.toLowerCase().endsWith(".svg");
  } catch {
    return false;
  }
}

function ArticleImage({ src, alt }: { src: string; alt: string }) {
  const [directFallbackFor, setDirectFallbackFor] = useState<string>();
  const useDirect = isSvgUrl(src) || directFallbackFor === src;

  return (
    // Article images can come from any source site.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={useDirect ? src : resizedImage(src, imageSlot.article)}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy={useDirect ? "no-referrer" : undefined}
      onError={useDirect ? undefined : () => setDirectFallbackFor(src)}
    />
  );
}

const markdownComponents: ComponentProps<typeof Markdown>["components"] = {
  a: ({ href, children }) => {
    const safe = allowedHref(href);
    if (!safe) {
      return <>{children}</>;
    }
    return (
      <a href={safe} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  },
  img: ({ src, alt }) => {
    const safe = allowedHref(typeof src === "string" ? src : undefined);
    if (!safe) {
      return null;
    }
    return <ArticleImage src={safe} alt={alt ?? ""} />;
  },
  table: ({ children }) => (
    <div className="article-table">
      <table>{children}</table>
    </div>
  ),
};

export const ArticleMarkdown = memo(function ArticleMarkdown({
  body,
}: {
  body: string;
}) {
  const markdown = useMemo(
    () => (isHtmlBody(body) ? htmlToMarkdown(body) : cleanMarkdownText(body)),
    [body],
  );

  return (
    <Markdown remarkPlugins={remarkPlugins} components={markdownComponents}>
      {markdown}
    </Markdown>
  );
});
