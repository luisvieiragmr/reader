"use node";

import type { Id } from "../_generated/dataModel";

export const ARTWORK_MAX_DIMENSION = 2400;
export const ARTWORK_JPEG_QUALITY = 88;
export const ARTWORK_SKIP_BYTES_THRESHOLD = 250 * 1024;

export type ArtworkBinary = {
  bytes: Uint8Array;
  mimeType: string;
};

/**
 * Compresses large generated editorial artwork (typically ~1.7 MB PNGs) into high-quality
 * mozjpeg JPEG (~200–350 KB) before writing to Convex file storage.
 * Falls back cleanly to the original bytes if `sharp` is unavailable or input is non-image test data.
 */
export async function compressArtworkForStorage(
  input: ArtworkBinary,
): Promise<ArtworkBinary> {
  if (input.bytes.byteLength === 0) {
    return input;
  }

  const normalizedMime = input.mimeType.trim().toLowerCase();
  if (
    (normalizedMime === "image/jpeg" ||
      normalizedMime === "image/jpg" ||
      normalizedMime === "image/webp") &&
    input.bytes.byteLength < ARTWORK_SKIP_BYTES_THRESHOLD
  ) {
    return input;
  }

  try {
    const { default: sharp } = await import("sharp");
    const compressed = await sharp(Buffer.from(input.bytes))
      .rotate()
      .resize({
        width: ARTWORK_MAX_DIMENSION,
        height: ARTWORK_MAX_DIMENSION,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({
        quality: ARTWORK_JPEG_QUALITY,
        mozjpeg: true,
      })
      .toBuffer();

    if (
      compressed.byteLength > 0 &&
      compressed.byteLength < input.bytes.byteLength
    ) {
      return {
        bytes: new Uint8Array(compressed),
        mimeType: "image/jpeg",
      };
    }
  } catch {
    // Graceful fallback when running under edge-runtime test stubs or invalid image bytes.
  }

  return input;
}

export async function storeCompressedArtwork(
  ctx: {
    storage: {
      store: (blob: Blob) => Promise<Id<"_storage">>;
    };
  },
  input: ArtworkBinary,
): Promise<Id<"_storage">> {
  const prepared = await compressArtworkForStorage(input);
  const copy = new Uint8Array(prepared.bytes.byteLength);
  copy.set(prepared.bytes);
  return await ctx.storage.store(
    new Blob([copy], { type: prepared.mimeType }),
  );
}
