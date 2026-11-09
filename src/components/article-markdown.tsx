"use client";

import { useMemo } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { htmlToMarkdown, isHtmlBody } from "@/lib/html-to-markdown";

function allowedHref(href?: string): string | null {
  if (!href) {
    return null;
  }
  let decoded = href.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    return null;
  }
  if (/^(https?:|mailto:)/i.test(decoded)) {
    return href;
  }
  return null;
}

export function ArticleMarkdown({ body }: { body: string }) {
  const markdown = useMemo(
    () => (isHtmlBody(body) ? htmlToMarkdown(body) : body),
    [body],
  );

  return (
    <Markdown
      remarkPlugins={[remarkGfm]}
      components={{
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
          return <img src={safe} alt={alt ?? ""} />;
        },
        table: ({ children }) => (
          <div className="article-table">
            <table>{children}</table>
          </div>
        ),
      }}
    >
      {markdown}
    </Markdown>
  );
}
