import { readArticles, saveSubmittedArticle } from "@/lib/reader-server";
import {
  convexForRequest,
  errorResponse,
  readJson,
} from "@/lib/convex-request";

export const maxDuration = 60;

export async function GET(request: Request): Promise<Response> {
  try {
    const convex = await convexForRequest(request);
    return Response.json(await readArticles(convex));
  } catch (error) {
    return errorResponse(error, "Could not load articles.");
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const convex = await convexForRequest(request);
    const saved = await saveSubmittedArticle(convex, await readJson(request));
    return Response.json(saved, { status: 201 });
  } catch (error) {
    return errorResponse(error, "Could not save that article.");
  }
}
