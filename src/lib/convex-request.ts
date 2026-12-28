import { auth } from "@clerk/nextjs/server";
import { ConvexHttpClient } from "convex/browser";
import { ConvexError } from "convex/values";
import { verifyClerkToken } from "@clerk/mcp-tools/next";
import { verifyMcpJwt } from "../../mcp/oauth";

export class HttpError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function convexUrl(): string {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!url) {
    throw new HttpError("NEXT_PUBLIC_CONVEX_URL is missing.", 500);
  }
  return url;
}

function convexClient(url: string, token: string): ConvexHttpClient {
  const client = new ConvexHttpClient(url);
  client.setAuth(token);
  return client;
}

/** Signed-in Clerk session for server pages and server actions. */
export async function convexForViewer(): Promise<ConvexHttpClient> {
  const url = convexUrl();
  const session = await auth();
  if (!session.userId) {
    throw new HttpError("Not authenticated", 401);
  }
  const token =
    (await session.getToken({ template: "convex" })) ??
    (await session.getToken());
  if (!token) {
    throw new HttpError(
      'Missing Convex auth token. In Clerk, create a JWT template named "convex" (or enable the Convex integration), then try again.',
      401,
    );
  }
  return convexClient(url, token);
}

/** Clerk session for the browser, or the MCP OAuth bearer for agents. */
export async function convexForRequest(request: Request): Promise<ConvexHttpClient> {
  const url = convexUrl();
  const header = request.headers.get("authorization");
  const bearer = header?.match(/^Bearer\s+(\S+)/i)?.[1];
  if (!bearer) {
    return convexForViewer();
  }

  try {
    await verifyMcpJwt(bearer);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Not authenticated";
    throw new HttpError(message, 401);
  }
  const verified = verifyClerkToken(
    await auth({ acceptsToken: "oauth_token" }),
    bearer,
  );
  if (!verified) {
    throw new HttpError("Not authenticated", 401);
  }
  return convexClient(url, bearer);
}

export async function readJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (!text) {
    return {};
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError("Invalid JSON.", 400);
  }
}

export function readerErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof HttpError) {
    return error.message;
  }
  if (error instanceof ConvexError) {
    const data = error.data;
    return typeof data === "string" ? data : error.message || fallback;
  }
  return error instanceof Error && error.message ? error.message : fallback;
}

export function errorResponse(error: unknown, fallback: string): Response {
  if (error instanceof HttpError) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  const message = readerErrorMessage(error, fallback);
  if (error instanceof ConvexError) {
    const status =
      message === "Preferences already exist."
        ? 409
        : message === "Preferences not found." ||
            message === "Learned interest not found." ||
            message === "Muted interest not found."
          ? 404
          : 400;
    return Response.json({ error: message }, { status });
  }
  const status = /not authenticated|sign in|missing convex auth|missing user or scope/i.test(
    message,
  )
    ? 401
    : /invalid|enter a valid|add at most|could not/i.test(message)
      ? 400
      : 500;
  return Response.json({ error: message }, { status });
}
