import {
  convexForRequest,
  errorResponse,
  readJson,
} from "@/lib/convex-request";
import {
  readLibraryStatus,
  triggerLibraryBackfill,
} from "@/lib/reader-server";

export async function GET(request: Request): Promise<Response> {
  try {
    const convex = await convexForRequest(request);
    return Response.json(await readLibraryStatus(convex));
  } catch (error) {
    return errorResponse(error, "Could not load library status.");
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJson(request);
    const force =
      body !== null &&
      typeof body === "object" &&
      "force" in body &&
      body.force === true;
    const convex = await convexForRequest(request);
    const enqueued = await triggerLibraryBackfill(convex, force);
    return Response.json({ enqueued });
  } catch (error) {
    return errorResponse(error, "Could not queue library backfill.");
  }
}
