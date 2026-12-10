export function isXUrl(url: URL): boolean {
  return /^(?:(?:www|mobile|m)\.)?(?:x|twitter)\.com$/i.test(url.hostname);
}

/** Focus mode and tracking parameters should not create a second saved article. */
export function canonicalXArticleUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (!isXUrl(url) || !/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return null;
    const match = /^\/([\w]{1,15})\/(status|article)\/(\d+)\/?$/.exec(url.pathname);
    if (!match) return null;
    const [, handle, kind, id] = match;
    // Older /i/article links use the article ID, which is not the post ID.
    const path = handle === "i" && kind === "article" ? "i/article" : `${handle.toLowerCase()}/status`;
    return `https://x.com/${path}/${id}`;
  } catch {
    return null;
  }
}
