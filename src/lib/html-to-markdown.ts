import {
  NodeHtmlMarkdown,
  PostProcessResult,
  type TranslatorConfigObject,
} from "node-html-markdown";

const translators: TranslatorConfigObject = {
  small: {
    surroundingNewlines: 2,
    postprocess: ({ content }) => {
      const label = content.trim();
      if (!label) {
        return PostProcessResult.RemoveNode;
      }
      return `**${label}**`;
    },
  },
  div: ({ node }) => {
    const style = node.getAttribute("style") ?? "";
    if (!/white-space\s*:\s*pre/i.test(style)) {
      return {};
    }
    return {
      noEscape: true,
      preserveWhitespace: true,
      surroundingNewlines: 2,
      prefix: "```\n",
      postfix: "\n```",
    };
  },
};

const markdown = new NodeHtmlMarkdown(
  {
    ignore: ["svg", "button", "iframe", "canvas", "video", "audio", "form"],
    emDelimiter: "*",
  },
  translators,
);

markdown.tableCellTranslators.set("code", {
  noEscape: true,
  spaceIfRepeatingChar: true,
  postprocess: ({ content }) => {
    const trimmed = content.replace(/\s+/g, " ").trim();
    if (!trimmed) {
      return PostProcessResult.RemoveNode;
    }
    return `\`${trimmed}\``;
  },
});

export function isHtmlBody(body: string): boolean {
  return /^\s*<(p|div|h[1-6]|ul|ol|blockquote|figure|pre|table|article|section)\b/i.test(
    body,
  );
}

function safeHref(href: string): string | null {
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

function stripUnsafeUrls(markdownText: string): string {
  const withoutImages = markdownText.replace(
    /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g,
    (match, _alt: string, href: string) => (safeHref(href) ? match : ""),
  );
  return withoutImages.replace(
    /(?<!!)\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g,
    (match, text: string, href: string) => (safeHref(href) ? match : text),
  );
}

function stripChromeAnchors(html: string): string {
  return html.replace(
    /<a\b[^>]*>\s*(?:<span[^>]*>)?\s*(?:Copy link to heading|Copy link|Permalink|Link to this heading|#|§)\s*(?:<\/span>)?\s*<\/a>/gi,
    "",
  );
}

export function htmlToMarkdown(html: string): string {
  return stripUnsafeUrls(markdown.translate(stripChromeAnchors(html))).trim();
}
