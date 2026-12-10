import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../../convex/_generated/api";
import { HttpError } from "./convex-request";

export const proofPattern = /^[a-f0-9]{64}$/;

export function bridgeKey() {
  const secret = process.env.SAFARI_EXTENSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new HttpError("Safari connections are unavailable.", 503);
  }
  return secret;
}

export function listSafariConnections(convex: ConvexHttpClient) {
  return convex.query(api.safari.list, { bridgeKey: bridgeKey(), now: Date.now() });
}

export function safariConvex() {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!url) throw new HttpError("Safari connections are unavailable.", 503);
  return new ConvexHttpClient(url);
}

function sign(value: string) {
  return createHmac("sha256", bridgeKey()).update(value).digest("hex");
}

export function hashProof(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function createConnectionRequest(challenge: string) {
  const payload = [randomBytes(16).toString("hex"), challenge, Date.now() + 10 * 60_000].join(".");
  return `${payload}.${sign(`connection:${payload}`)}`;
}

export function parseConnectionRequest(value: string) {
  const match = /^([a-f0-9]{32})\.([a-f0-9]{64})\.(\d{13})\.([a-f0-9]{64})$/.exec(value);
  if (!match) return null;
  const [, requestId, challenge, expires, signature] = match;
  const expected = sign(`connection:${requestId}.${challenge}.${expires}`);
  const approvalExpiresAt = Number(expires);
  if (
    !timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex")) ||
    approvalExpiresAt <= Date.now()
  ) return null;
  return { requestId, challenge, approvalExpiresAt };
}

export function connectionCredential(requestId: string, verifier: string) {
  return sign(`credential:${requestId}:${verifier}`);
}

export async function readSafariJson(request: Request, maxBytes = 16_384) {
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError("Invalid request.", 400);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new HttpError("Request is too large.", 413);
      chunks.push(value);
    }
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (typeof body !== "object" || !body || Array.isArray(body)) {
      throw new HttpError("Invalid request.", 400);
    }
    return body as Record<string, unknown>;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError("Invalid request.", 400);
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export function safariResponse(body: object, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function safariError(error: unknown) {
  if (error instanceof HttpError) return safariResponse({ error: error.message }, error.status);
  console.error("Safari extension request failed", error instanceof Error ? error.name : "UnknownError");
  return safariResponse({ error: "Reader could not complete the request. Try again." }, 500);
}
