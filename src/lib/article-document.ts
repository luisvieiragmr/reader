export const MAX_PDF_BYTES = 64 * 1024 * 1024;
const PDF_HEADER = [0x25, 0x50, 0x44, 0x46] as const;

export function startsWithPdf(bytes: Uint8Array): boolean {
  return PDF_HEADER.every((byte, index) => bytes[index] === byte);
}

export function isPdfContentType(contentType: string): boolean {
  return contentType.toLowerCase().includes("application/pdf");
}

export class ArticleSizeError extends Error {
  constructor(isPdf: boolean) {
    super(isPdf ? "This PDF exceeds Reader’s 64 MiB limit." : "This article is too large to save.");
  }
}
