import type { MagazinePrintRole } from "./magazine-graphics";
import type { MagazineArtStyle } from "./magazine-styles";

const DEFAULT_NANO_BANANA_MODELS = [
  "gemini-2.5-flash-image",
  "gemini-3.1-flash-image-preview",
] as const;

const PRINT_NANO_BANANA_MODELS = [
  "gemini-3.1-flash-image-preview",
  "gemini-2.5-flash-image",
] as const;

export const MAX_ARTICLE_PLATES = 3;
export const MAX_PRINT_ARTICLE_PLATES = 6;

export function selectPiecesForArtwork<
  T extends { kind: string },
>(pieces: readonly T[], maxPlates = MAX_ARTICLE_PLATES): T[] {
  const eligible = pieces.filter((piece) => piece.kind !== "marginalia");
  const commissioned = eligible.filter((piece) => piece.kind === "commissioned");
  const others = eligible.filter((piece) => piece.kind !== "commissioned");
  return [...commissioned, ...others].slice(0, maxPlates);
}

/**
 * Selects feature pieces for full-bleed artwork plates in Print-ready editions:
 * prioritizes commissioned pieces, then other pieces curated as print features,
 * then remaining eligible pieces up to `maxPlates` (default 6).
 */
export function selectPrintPiecesForArtwork<
  T extends { kind: string; printRole?: MagazinePrintRole },
>(pieces: readonly T[], maxPlates = MAX_PRINT_ARTICLE_PLATES): T[] {
  const eligible = pieces.filter(
    (piece) => piece.kind !== "marginalia" && (!piece.printRole || piece.printRole === "feature"),
  );
  const commissioned = eligible.filter((piece) => piece.kind === "commissioned");
  const printFeatures = eligible.filter(
    (piece) => piece.kind !== "commissioned" && piece.printRole === "feature",
  );
  const unassigned = eligible.filter(
    (piece) => piece.kind !== "commissioned" && piece.printRole === undefined,
  );
  const pool =
    printFeatures.length > 0
      ? [...commissioned, ...printFeatures]
      : [...commissioned, ...unassigned];
  return pool.slice(0, maxPlates);
}

// Assign the spread before filtering already-illustrated pieces on subsequent prep runs.
export function planPrintArtwork<T extends { kind: string; printRole?: MagazinePrintRole }>(
  pieces: readonly T[],
) {
  return selectPrintPiecesForArtwork(pieces).map((piece, index) => ({
    piece,
    aspectRatio: index === 0 ? ("3:2" as const) : ("3:4" as const),
  }));
}

export type NanoBananaAspectRatio = "3:4" | "16:9" | "3:2" | "4:3";

export type GeneratedArtwork = {
  bytes: Uint8Array;
  base64: string;
  mimeType: string;
  model: string;
};

export class NanoBananaError extends Error {
  readonly status: number;
  readonly isQuota: boolean;

  constructor(message: string, status: number, isQuota = false) {
    super(message);
    this.name = "NanoBananaError";
    this.status = status;
    this.isQuota = isQuota;
  }
}

type GeminiInlineDataPart = {
  inlineData?: {
    mimeType?: string;
    data?: string;
  };
  inline_data?: {
    mime_type?: string;
    data?: string;
  };
};

type GeminiResponse = {
  candidates?: Array<{
    content?: {
      parts?: GeminiInlineDataPart[];
    };
  }>;
  error?: {
    code?: number;
    message?: string;
  };
};

function decodeBase64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(base64, "base64"));
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function buildCoverPrompt({
  style,
  themeTitle,
  visualBrief,
}: {
  style: MagazineArtStyle;
  themeTitle: string;
  visualBrief: string;
}): string {
  return [
    `Create a full-bleed 3:4 portrait editorial magazine cover artwork in "${style.name}" style for an issue themed "${themeTitle}".`,
    "",
    "Art Style Bible:",
    style.styleBible,
    "",
    "Cover Composition:",
    style.coverCompositionRules,
    "Leave the top third as a single quiet field for the masthead and large two-line title. Let the main silhouette rise to meet that space. Use one dominant visual metaphor, a striking crop, and a tiny second detail that rewards a closer look.",
    "",
    "Subject & Visual Metaphor:",
    visualBrief,
    "",
    "Output a clean edge-to-edge 3:4 artwork with zero text, zero letters, zero logos, and zero borders.",
  ].join("\n");
}

export function buildArticlePlatePrompt({
  style,
  articleTitle,
  visualBrief,
  hasCoverReference,
  aspectRatio = "3:4",
}: {
  style: MagazineArtStyle;
  articleTitle: string;
  visualBrief: string;
  hasCoverReference: boolean;
  aspectRatio?: "3:2" | "3:4";
}): string {
  const spread = aspectRatio === "3:2";
  return [
    spread
      ? "Create one continuous 3:2 landscape illustration for an A5 double-page essay opener."
      : "Create a full-bleed 3:4 portrait illustration for the page facing an essay.",
    hasCoverReference
      ? "Use the ink, grain and palette of the attached issue cover reference image. Reinterpret one small motif from the cover in an unexpected way."
      : style.name,
    style.styleBible,
    spread
      ? "Place the main subject on the right, near 76% across and 60% down. Keep the upper left two thirds of the left page and top quarter of the right quiet for overprinted type. Lead the eye across the lower third. Keep critical details away from the centre fold and outer 6%. No physical book mockup, seams or panels."
      : style.plateCompositionRules,
    `Article Subject ("${articleTitle}"):`,
    visualBrief,
    "",
    "Use the reference image strictly for visual style, medium, texture, and color harmony — create a fresh original composition for this article. Output edge-to-edge artwork with zero text, zero letters, and zero borders.",
  ].join("\n");
}

function supportsImageSizeConfig(model: string): boolean {
  return /^gemini-3/i.test(model);
}

async function callNanoBananaModel({
  apiKey,
  model,
  prompt,
  referenceImage,
  imageSize,
  aspectRatio = "3:4",
}: {
  apiKey: string;
  model: string;
  prompt: string;
  referenceImage?: { base64: string; mimeType: string };
  imageSize?: "1K" | "2K" | "4K";
  aspectRatio?: NanoBananaAspectRatio;
}): Promise<GeneratedArtwork> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model,
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const parts: Array<Record<string, unknown>> = [];
  if (referenceImage) {
    parts.push({
      inlineData: {
        mimeType: referenceImage.mimeType,
        data: referenceImage.base64,
      },
    });
  }
  parts.push({ text: prompt });

  const imageConfig: Record<string, string> = {
    aspectRatio,
    ...(imageSize ? { imageSize } : {}),
  };

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts }],
      generationConfig: {
        responseModalities: ["IMAGE"],
        imageConfig,
      },
    }),
  });

  const payload = (await response.json().catch(() => null)) as
    | GeminiResponse
    | null;

  if (!response.ok) {
    const rawMsg =
      payload?.error?.message || `Nano Banana request failed (${response.status})`;
    const isQuota =
      response.status === 429 ||
      rawMsg.toLowerCase().includes("quota") ||
      rawMsg.toLowerCase().includes("free_tier");
    throw new NanoBananaError(rawMsg, response.status, isQuota);
  }

  const responseParts = payload?.candidates?.[0]?.content?.parts ?? [];
  for (const part of responseParts) {
    const data = part.inlineData?.data ?? part.inline_data?.data;
    const mimeType =
      part.inlineData?.mimeType ?? part.inline_data?.mime_type ?? "image/png";
    if (typeof data === "string" && data.length > 0) {
      return {
        bytes: decodeBase64ToBytes(data),
        base64: data,
        mimeType,
        model,
      };
    }
  }

  throw new NanoBananaError(
    `Nano Banana (${model}) returned no image data.`,
    502,
    false,
  );
}

export async function generateNanoBananaArtwork({
  apiKey,
  prompt,
  preferredModel,
  referenceImage,
  printQuality = false,
  aspectRatio = "3:4",
}: {
  apiKey: string;
  prompt: string;
  preferredModel?: string;
  referenceImage?: { base64: string; mimeType: string };
  printQuality?: boolean;
  aspectRatio?: NanoBananaAspectRatio;
}): Promise<GeneratedArtwork> {
  const defaults = printQuality
    ? PRINT_NANO_BANANA_MODELS
    : DEFAULT_NANO_BANANA_MODELS;
  const models = preferredModel
    ? [preferredModel, ...defaults.filter((m) => m !== preferredModel)]
    : [...defaults];

  let lastError: unknown = null;
  for (const model of models) {
    const requestedSize =
      printQuality && supportsImageSizeConfig(model)
        ? aspectRatio === "3:2" ? "4K" : "2K"
        : undefined;
    try {
      return await callNanoBananaModel({
        apiKey,
        model,
        prompt,
        referenceImage,
        imageSize: requestedSize,
        aspectRatio,
      });
    } catch (error) {
      // If a model rejected imageSize on a 400 Invalid Argument, retry once without imageSize.
      if (
        requestedSize &&
        error instanceof NanoBananaError &&
        error.status === 400
      ) {
        try {
          return await callNanoBananaModel({
            apiKey,
            model,
            prompt,
            referenceImage,
            aspectRatio,
          });
        } catch (retryError) {
          lastError = retryError;
          if (retryError instanceof NanoBananaError && retryError.status === 401) {
            throw retryError;
          }
          continue;
        }
      }
      lastError = error;
      if (error instanceof NanoBananaError && error.status === 401) {
        throw error;
      }
    }
  }

  if (lastError instanceof NanoBananaError) {
    throw lastError;
  }
  throw new NanoBananaError(
    lastError instanceof Error ? lastError.message : "Nano Banana generation failed.",
    500,
    false,
  );
}
