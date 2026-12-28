/** Widths the Next.js image optimizer will accept. */
export const imageSlot = {
  saved: 128,
  cover: 256,
  highlight: 640,
  article: 1200,
} as const;

/** True for Convex Storage URLs or local dev endpoints that should bypass `/_next/image`. */
export function isDirectStorageImage(src: string): boolean {
  try {
    const parsed = new URL(src);
    if (parsed.pathname.includes("/api/storage/")) {
      return true;
    }
    return (
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "::1"
    );
  } catch {
    return false;
  }
}

/** Same-origin resized copy. The browser decodes this size, not the original. */
export function resizedImage(
  src: string,
  width: (typeof imageSlot)[keyof typeof imageSlot],
): string {
  const params = new URLSearchParams({
    url: src,
    w: String(width),
    q: "75",
  });
  return `/_next/image?${params.toString()}`;
}
