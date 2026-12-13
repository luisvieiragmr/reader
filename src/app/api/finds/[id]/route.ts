import { ConvexError } from "convex/values";
import { dismissFind, saveFind } from "@/lib/reader-server";
import {
  convexForRequest,
  errorResponse,
  HttpError,
  readerErrorMessage,
  readJson,
} from "@/lib/convex-request";

export const maxDuration = 60;

function findErrorResponse(error: unknown, fallback: string): Response {
  if (
    error instanceof ConvexError &&
    readerErrorMessage(error, fallback) === "Find not found."
  ) {
    return Response.json({ error: "Find not found." }, { status: 404 });
  }
  return errorResponse(error, fallback);
}

function parseFallbackUrl(body: unknown): string | undefined {
  if (!body || typeof body !== "object" || !("url" in body)) {
    return undefined;
  }
  const url = (body as { url?: unknown }).url;
  if (url === undefined) {
    return undefined;
  }
  if (typeof url !== "string") {
    throw new HttpError("Invalid URL.", 400);
  }
  return url;
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { id } = await params;
    const convex = await convexForRequest(request);
    await dismissFind(convex, id);
    return Response.json({ ok: true });
  } catch (error) {
    return findErrorResponse(error, "Could not dismiss that article.");
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { id } = await params;
    const convex = await convexForRequest(request);
    const fallbackUrl = parseFallbackUrl(await readJson(request));
    const saved = await saveFind(convex, id, fallbackUrl);
    return Response.json(saved);
  } catch (error) {
    return findErrorResponse(error, "Could not save that article.");
  }
}
