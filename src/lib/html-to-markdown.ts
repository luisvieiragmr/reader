import {
  NodeHtmlMarkdown,
  PostProcessResult,
  type TranslatorConfigFactory,
  type TranslatorConfigObject,
} from "node-html-markdown";

type TranslatorNode = Parameters<TranslatorConfigFactory>[0]["node"];

const LAZY_SRC_ATTRIBUTES = [
  "data-src",
  "data-lazy-src",
  "data-original",
  "data-orig-file",
  "data-actualsrc",
  "data-image-src",
  "data-hi-res-src",
  "data-full-url",
  "data-url",
] as const;

const LAZY_SRCSET_ATTRIBUTES = [
  "data-srcset",
  "data-lazy-srcset",
  "srcset",
] as const;

export function isPlaceholderImageSrc(src: string | null | undefined): boolean {
  if (!src) {
    return true;
  }
  const trimmed = src.trim();
  if (!trimmed) {
    return true;
  }
  if (/^data:/i.test(trimmed)) {
    return true;
  }
  if (
    /(?:^|\/)(?:placeholder|blank|spacer|pixel|transparent|1x1)[._-]/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  return false;
}

export function pickBestSrcsetUrl(srcset: string | null | undefined): string {
  if (!srcset) {
    return "";
  }
  // Split between srcset candidates without splitting commas inside CDN transform URLs
  // such as Substack/Cloudinary `w_424,c_limit,f_auto`.
  const entries = srcset.split(/(?<=\d[wx]),\s*|,\s+/i);
  let bestUrl = "";
  let bestScore = -1;
  for (const entry of entries) {
    const tokens = entry.trim().split(/\s+/);
    const candidate = (tokens[0] ?? "").replace(/,+$/, "");
    if (!candidate || isPlaceholderImageSrc(candidate)) {
      continue;
    }
    const descriptor = tokens[1] ?? "";
    let score = 0;
    const widthMatch = descriptor.match(/^(\d+(?:\.\d+)?)w$/i);
    const densityMatch = descriptor.match(/^(\d+(?:\.\d+)?)x$/i);
    if (widthMatch) {
      score = Number.parseFloat(widthMatch[1]);
    } else if (densityMatch) {
      score = Number.parseFloat(densityMatch[1]) * 1000;
    }
    if (score >= bestScore) {
      bestScore = score;
      bestUrl = candidate;
    }
  }
  return bestUrl;
}

function encodeMarkdownUrl(url: string): string {
  return url
    .trim()
    .replace(/\s+/g, "%20")
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29");
}

function resolveImgNodeSrc(
  node: TranslatorNode,
  parent?: TranslatorNode,
): string {
  const direct = node.getAttribute("src");
  if (direct && !isPlaceholderImageSrc(direct)) {
    return direct.trim();
  }
  for (const attr of LAZY_SRC_ATTRIBUTES) {
    const value = node.getAttribute(attr);
    if (value && !isPlaceholderImageSrc(value)) {
      return value.trim();
    }
  }
  for (const attr of LAZY_SRCSET_ATTRIBUTES) {
    const best = pickBestSrcsetUrl(node.getAttribute(attr));
    if (best) {
      return best;
    }
  }
  if (parent && parent.tagName?.toUpperCase() === "PICTURE") {
    const children = parent.childNodes
      ? Array.from(parent.childNodes as ArrayLike<unknown>)
      : [];
    for (const child of children) {
      const el = child as Partial<TranslatorNode>;
      if (el.tagName?.toUpperCase() !== "SOURCE" || !el.getAttribute) {
        continue;
      }
      for (const attr of LAZY_SRCSET_ATTRIBUTES) {
        const best = pickBestSrcsetUrl(el.getAttribute(attr));
        if (best) {
          return best;
        }
      }
      const sourceSrc = el.getAttribute("src");
      if (sourceSrc && !isPlaceholderImageSrc(sourceSrc)) {
        return sourceSrc.trim();
      }
    }
  }
  return "";
}

const imgTranslator: TranslatorConfigFactory = ({ node, parent }) => {
  const rawSrc = resolveImgNodeSrc(node, parent);
  if (!rawSrc) {
    return { ignore: true };
  }
  const src = encodeMarkdownUrl(rawSrc);
  const alt = (node.getAttribute("alt") ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/([[\]])/g, "\\$1");
  const title = (node.getAttribute("title") ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/"/g, '\\"');
  return {
    content: `![${alt}](${src}${title ? ` "${title}"` : ""})`,
    recurse: false,
  };
};

const translators: TranslatorConfigObject = {
  img: imgTranslator,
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

markdown.aTagTranslators.set("img", imgTranslator);
markdown.tableCellTranslators.set("img", imgTranslator);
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

function stripUnsafeUrls(markdownText: string): string {
  const withoutUnsafeImages = markdownText.replace(
    /!\[((?:\\.|[^\]])*)\]\(([^)\s]+)(?:\s+"(?:\\.|[^"])*")?\)/g,
    (match, _alt: string, href: string) => (safeHref(href) ? match : ""),
  );
  const withoutUnsafeLinkedImages = withoutUnsafeImages.replace(
    /\[\s*(!\[(?:\\.|[^\]])*\]\([^)\s]+(?:\s+"(?:\\.|[^"])*")?\))\s*\]\(([^)\s]+)(\s+"(?:\\.|[^"])*")?\)/g,
    (_match, innerImage: string, href: string, title = "") =>
      safeHref(href) ? `[${innerImage}](${href}${title})` : innerImage,
  );
  return withoutUnsafeLinkedImages.replace(
    /(?<!!)\[(?!\s*\!\[)([^\]]*)\]\(([^)\s]+)(?:\s+"(?:\\.|[^"])*")?\)/g,
    (match, text: string, href: string) => (safeHref(href) ? match : text),
  );
}

function stripChromeAnchors(html: string): string {
  return html
    .replace(/&#8288;|&#x2060;|\u2060/gi, "")
    .replace(
      /<span[^>]*>\s*\(opens in a new (?:window|tab)\)\s*<\/span>/gi,
      "",
    )
    .replace(/\s*\(opens in a new (?:window|tab)\)/gi, "")
    .replace(
      /<a\b[^>]*>\s*(?:<span[^>]*>)?\s*(?:Copy link to heading|Copy link|Permalink|Link to this heading|#|§)\s*(?:<\/span>)?\s*<\/a>/gi,
      "",
    );
}

export function cleanMarkdownText(markdownText: string): string {
  return markdownText
    .replace(/\u2060/g, "")
    .replace(/\s*\(opens in a new (?:window|tab)\)/gi, "")
    .replace(
      /(?<!!)\[(?!\s*\!\[)([^\]]*)\]\(([^)\s]+(?:\s+"(?:\\.|[^"])*")?)\)/g,
      (_match, rawText: string, target: string, offset: number, source: string) => {
        const leading = /^\s+/.test(rawText);
        const trailing = /\s+$/.test(rawText);
        const trimmed = rawText.trim();
        if (!trimmed) {
          return "";
        }
        const prevChar = offset > 0 ? source[offset - 1] : "";
        const nextChar = source[offset + _match.length] ?? "";
        const needsLeadSpace =
          leading && prevChar !== "" && !/[\s([{"'“‘]/.test(prevChar);
        const needsTrailSpace =
          trailing && nextChar !== "" && !/[\s.,;:!?)\]}"'”’]/.test(nextChar);
        return `${needsLeadSpace ? " " : ""}[${trimmed}](${target})${needsTrailSpace ? " " : ""}`;
      },
    );
}

export function htmlToMarkdown(html: string): string {
  return cleanMarkdownText(
    stripUnsafeUrls(markdown.translate(stripChromeAnchors(html))),
  ).trim();
}
