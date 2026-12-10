// This function is serialized by scripting.executeScript. Keep every dependency
// inside it: it runs in the tab's isolated world, without the extension token.
globalThis.captureXArticle = async function captureXArticle(expectedUrl) {
  const openArticle = "Open the full X article, wait for it to load, then save again.";
  function canonical(value) {
    try {
      const url = new URL(value);
      if (!/^(?:(?:www|mobile|m)\.)?(?:x|twitter)\.com$/i.test(url.hostname)
        || !/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return null;
      const match = /^\/([\w]{1,15})\/(status|article)\/(\d+)\/?$/.exec(url.pathname);
      if (!match) return null;
      const [, handle, kind, id] = match;
      const path = handle === "i" && kind === "article" ? "i/article" : `${handle.toLowerCase()}/status`;
      return `https://x.com/${path}/${id}`;
    } catch { return null; }
  }
  const expected = canonical(expectedUrl);
  if (!expected) return { error: openArticle };

  function hidden(element) {
    if (element.closest('[hidden],[aria-hidden="true"],[inert]')) return true;
    for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor);
      if (style.display === "none" || style.visibility === "hidden") return true;
    }
    return false;
  }
  function absolute(value) {
    try {
      const url = new URL(value, location.href);
      return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : null;
    } catch { return null; }
  }
  function clean(original) {
    const clone = original.cloneNode(true);
    const originals = [original, ...original.querySelectorAll("*")];
    const copies = [clone, ...clone.querySelectorAll("*")];
    for (let i = 0; i < copies.length; i++) {
      let copy = copies[i];
      const source = originals[i];
      if (source.matches('script,style,svg,iframe,object,embed,form,input,textarea,select,button,canvas,video,audio,template,noscript,[role="button"],[role="menu"]') || hidden(source)) {
        copy.remove();
        continue;
      }
      const href = source.tagName === "A" && source.getAttribute("href")
        ? absolute(source.getAttribute("href")) : null;
      const src = source.tagName === "IMG" && (source.currentSrc || source.getAttribute("src"))
        ? absolute(source.currentSrc || source.getAttribute("src")) : null;
      const alt = source.getAttribute("alt");
      const start = source.tagName === "OL" ? source.getAttribute("start") : null;

      // Older X articles use Draft.js block divs and inline styling for emphasis.
      let tag;
      if (source.matches("div.public-DraftStyleDefault-block")) tag = "p";
      if (source.tagName === "SPAN" && /^(bold|[6-9]00)$/.test(source.style.fontWeight)) tag = "strong";
      if (source.tagName === "SPAN" && source.style.fontStyle === "italic") tag = "em";
      if (tag) {
        const replacement = document.createElement(tag);
        replacement.append(...Array.from(copy.childNodes));
        copy.replaceWith(replacement);
        copy = replacement;
      }
      for (const attr of Array.from(copy.attributes)) copy.removeAttribute(attr.name);
      if (href) copy.setAttribute("href", href);
      if (src) {
        copy.setAttribute("src", src);
        copy.setAttribute("alt", alt ?? "");
      } else if (source.tagName === "IMG") {
        copy.remove();
      }
      if (start && /^\d{1,6}$/.test(start)) copy.setAttribute("start", start);
    }
    const comments = document.createTreeWalker(clone, 128); // SHOW_COMMENT
    const remove = [];
    while (comments.nextNode()) remove.push(comments.currentNode);
    for (const comment of remove) comment.remove();
    return clone;
  }

  function snapshot() {
    const canonicalLink = document.querySelector('link[rel="canonical"]')?.getAttribute("href");
    if (canonicalLink && canonical(canonicalLink) !== expected) return null;
    const bodies = Array.from(document.querySelectorAll(
      '[data-article-part="body"], [data-testid="twitterArticleReadView"] [data-testid="twitterArticleRichTextView"]',
    )).filter((element) => !hidden(element));
    if (bodies.length !== 1) return null;
    const body = bodies[0];
    const legacy = body.closest('[data-testid="twitterArticleReadView"]');
    const scope = legacy || body.parentElement;
    const title = scope?.querySelector('[data-article-part="title"], [data-testid="twitter-article-title"], [data-testid="twitterArticleReadViewTitle"], h1')?.textContent?.trim();
    if (!scope || !title || scope.querySelector('[aria-busy="true"], [role="progressbar"], [data-testid="tweet-text-show-more-link"]')) return null;

    // On a conversation page, match the enclosing post as well as the URL so a
    // quoted article or stale SPA content cannot be saved as the current post.
    let post = scope.closest("article");
    if (legacy && post === legacy) post = post.parentElement?.closest("article") ?? null;
    if (post) {
      const permalinks = Array.from(post.querySelectorAll("a[href]"))
        .filter((link) => !body.contains(link))
        .map((link) => canonical(absolute(link.getAttribute("href"))))
        .filter(Boolean);
      if (!permalinks.includes(expected)) return null;
    }

    const content = clean(body);
    const text = content.textContent.replace(/\s+/g, " ").trim();
    if (text.replace(/[^\p{L}\p{N}]/gu, "").length < 80 || text === title) return null;
    const cover = scope.querySelector('[data-article-part="cover"] img, [data-testid="tweetPhoto"] img');
    if (cover && !body.contains(cover)) content.prepend(clean(cover));
    const html = content.innerHTML;
    if (html.length > 700_000) return { error: "This X article is too large to save." };

    const authorUrl = document.querySelector('meta[property="article:author"]')?.getAttribute("content");
    const handle = new URL(expected).pathname.split("/")[1];
    const profile = authorUrl ? absolute(authorUrl) : null;
    const profilePath = handle === "i" && profile ? new URL(profile).pathname : `/${handle}`;
    const author = Array.from((post || scope).querySelectorAll("a[href]"))
      .filter((link) => !body.contains(link))
      .find((link) => {
        const href = absolute(link.getAttribute("href"));
        return href && new URL(href).pathname.toLowerCase() === profilePath.toLowerCase()
          && link.textContent.trim() && !link.textContent.trim().startsWith("@");
      })?.textContent.trim();
    const date = document.querySelector('meta[property="article:published_time"]')?.getAttribute("content")
      || (post || scope).querySelector("time[datetime]")?.getAttribute("datetime");
    const publishedAt = date ? Date.parse(date) : NaN;
    return {
      kind: "x-article", url: location.href, title, html,
      ...(author ? { author } : {}),
      ...(Number.isFinite(publishedAt) ? { publishedAt } : {}),
    };
  }

  // Wait for article hydration and a stable body. Never fall back to the whole
  // page or a server fetch when X only exposes a preview or a sign-in screen.
  let previous;
  let stableSince = 0;
  const deadline = Date.now() + 8000;
  do {
    if (canonical(location.href) !== expected) return { error: "The X page changed. Click Save to Reader again." };
    let capture;
    try { capture = snapshot(); } catch {
      return { error: "Reader could not capture this X article. Reload the page and try again." };
    }
    if (capture?.error) return capture;
    const signature = capture ? JSON.stringify(capture) : undefined;
    if (signature && signature === previous && Date.now() - stableSince >= 750) return capture;
    if (signature !== previous) stableSince = Date.now();
    previous = signature;
    await new Promise((resolve) => setTimeout(resolve, 250));
  } while (Date.now() < deadline);
  return { error: openArticle };
};
