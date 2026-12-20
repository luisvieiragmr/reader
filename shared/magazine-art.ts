import type { MagazineArtStyle } from "./magazine-styles";

const DEFAULT_NANO_BANANA_MODELS = [
  "gemini-2.5-flash-image",
  "gemini-3.1-flash-image-preview",
] as const;

export const MAX_ARTICLE_PLATES = 3;

export function selectPiecesForArtwork<
  T extends { kind: string },
>(pieces: readonly T[], maxPlates = MAX_ARTICLE_PLATES): T[] {
  const eligible = pieces.filter((piece) => piece.kind !== "marginalia");
  const commissioned = eligible.filter((piece) => piece.kind === "commissioned");
  const others = eligible.filter((piece) => piece.kind !== "commissioned");
  return [...commissioned, ...others].slice(0, maxPlates);
}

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
}: {
  style: MagazineArtStyle;
  articleTitle: string;
  visualBrief: string;
  hasCoverReference: boolean;
}): string {
  return [
    hasCoverReference
      ? `Create a full-bleed 3:4 portrait editorial article intro illustration matching the EXACT visual style, medium, paper grain, geometry, and color palette of the attached issue cover reference image.`
      : `Create a full-bleed 3:4 portrait editorial article intro illustration in "${style.name}" style.`,
    "",
    "Art Style Bible:",
    style.styleBible,
    "",
    "Plate Composition:",
    style.plateCompositionRules,
    "",
    `Article Subject ("${articleTitle}"):`,
    visualBrief,
    "",
    "Use the reference image strictly for visual style, medium, texture, and color harmony — create a fresh original composition for this article. Output edge-to-edge artwork with zero text, zero letters, and zero borders.",
  ].join("\n");
}

async function callNanoBananaModel({
  apiKey,
  model,
  prompt,
  referenceImage,
}: {
  apiKey: string;
  model: string;
  prompt: string;
  referenceImage?: { base64: string; mimeType: string };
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

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts }],
      generationConfig: {
        responseModalities: ["IMAGE"],
        imageConfig: {
          aspectRatio: "3:4",
        },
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
}: {
  apiKey: string;
  prompt: string;
  preferredModel?: string;
  referenceImage?: { base64: string; mimeType: string };
}): Promise<GeneratedArtwork> {
  const models = preferredModel
    ? [
        preferredModel,
        ...DEFAULT_NANO_BANANA_MODELS.filter((m) => m !== preferredModel),
      ]
    : [...DEFAULT_NANO_BANANA_MODELS];

  let lastError: unknown = null;
  for (const model of models) {
    try {
      return await callNanoBananaModel({
        apiKey,
        model,
        prompt,
        referenceImage,
      });
    } catch (error) {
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
