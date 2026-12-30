// @vitest-environment node
import sharp from "sharp";
import { describe, expect, test } from "vitest";
import {
  ARTWORK_MAX_DIMENSION,
  compressArtworkForStorage,
} from "./lib/compressArtwork";

describe("compressArtworkForStorage", () => {
  test("converts large high-res PNG artwork to resized mozjpeg JPEG with major size reduction", async () => {
    // Build a 3000x2000 smooth editorial-style gradient with subtle organic grain
    // (realistic photographic/illustrative image where PNG is multi-MB and JPEG is compact).
    const width = 3000;
    const height = 2000;
    const raw = Buffer.alloc(width * height * 3);
    let seed = 1337;
    for (let y = 0; y < height; y += 1) {
      const ny = y / height;
      for (let x = 0; x < width; x += 1) {
        const nx = x / width;
        seed = (seed * 1664525 + 1013904223) >>> 0;
        const grain = ((seed >>> 24) & 7) - 3;
        const idx = (y * width + x) * 3;
        const r = Math.round(128 + 90 * Math.sin(nx * 6 + ny * 3) + grain);
        const g = Math.round(128 + 80 * Math.cos(nx * 4 - ny * 5) + grain);
        const b = Math.round(128 + 70 * Math.sin((nx + ny) * 5) + grain);
        raw[idx] = Math.max(0, Math.min(255, r));
        raw[idx + 1] = Math.max(0, Math.min(255, g));
        raw[idx + 2] = Math.max(0, Math.min(255, b));
      }
    }
    const pngBuffer = await sharp(raw, {
      raw: { width, height, channels: 3 },
    })
      .png({ compressionLevel: 6 })
      .toBuffer();

    const result = await compressArtworkForStorage({
      bytes: new Uint8Array(pngBuffer),
      mimeType: "image/png",
    });

    expect(result.mimeType).toBe("image/jpeg");
    expect(result.bytes.byteLength).toBeLessThan(pngBuffer.byteLength * 0.5);

    const meta = await sharp(Buffer.from(result.bytes)).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(ARTWORK_MAX_DIMENSION);
    expect(meta.height).toBe(1600);
  });

  test("falls back gracefully on non-image stub bytes", async () => {
    const stub = new Uint8Array([137, 80, 78, 71]);
    const result = await compressArtworkForStorage({
      bytes: stub,
      mimeType: "image/png",
    });
    expect(result.mimeType).toBe("image/png");
    expect(result.bytes).toBe(stub);
  });

  test("passes small JPEGs through unchanged", async () => {
    const smallJpeg = await sharp({
      create: {
        width: 64,
        height: 64,
        channels: 3,
        background: { r: 220, g: 180, b: 120 },
      },
    })
      .jpeg({ quality: 85 })
      .toBuffer();

    const input = new Uint8Array(smallJpeg);
    const result = await compressArtworkForStorage({
      bytes: input,
      mimeType: "image/jpeg",
    });
    expect(result.mimeType).toBe("image/jpeg");
    expect(result.bytes).toBe(input);
  });
});
