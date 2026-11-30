/** Widths the Next.js image optimizer will accept. */
export const imageSlot = {
  saved: 128,
  cover: 256,
  highlight: 640,
  article: 1200,
} as const;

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
