import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const X_OAUTH_COOKIE = "queue_x_oauth";
export const X_OAUTH_TTL_SECONDS = 10 * 60;

export type XOAuthCookiePayload = {
  state: string;
  codeVerifier: string;
  redirectUri: string;
  createdAt: number;
};

export function xClientId(): string | null {
  const value = process.env.X_CLIENT_ID?.trim();
  return value || null;
}

export function isXBookmarksConfigured(): boolean {
  return xClientId() !== null;
}

export function resolveXRedirectUri(request: Request): string {
  const configured = process.env.X_REDIRECT_URI?.trim();
  if (configured) {
    return configured;
  }
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim();
  const forwardedHost = request.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  if (forwardedProto && forwardedHost) {
    return `${forwardedProto}://${forwardedHost}/api/x/callback`;
  }
  return `${new URL(request.url).origin}/api/x/callback`;
}

export function createPkcePair(): {
  state: string;
  codeVerifier: string;
  codeChallenge: string;
} {
  const state = randomBytes(32).toString("base64url");
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");
  return { state, codeVerifier, codeChallenge };
}

export function serializeOAuthCookie(payload: XOAuthCookiePayload): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

export function parseOAuthCookie(
  raw: string | undefined,
): XOAuthCookiePayload | null {
  if (!raw) return null;
  try {
    const decoded = Buffer.from(raw, "base64url").toString("utf8");
    const parsed: unknown = JSON.parse(decoded);
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    if (
      typeof record.state !== "string" ||
      typeof record.codeVerifier !== "string" ||
      typeof record.redirectUri !== "string" ||
      typeof record.createdAt !== "number" ||
      !Number.isFinite(record.createdAt)
    ) {
      return null;
    }
    if (
      !record.state ||
      !record.codeVerifier ||
      !/^https?:\/\//i.test(record.redirectUri)
    ) {
      return null;
    }
    if (Date.now() - record.createdAt > X_OAUTH_TTL_SECONDS * 1000) {
      return null;
    }
    return {
      state: record.state,
      codeVerifier: record.codeVerifier,
      redirectUri: record.redirectUri,
      createdAt: record.createdAt,
    };
  } catch {
    return null;
  }
}

export function statesMatch(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
