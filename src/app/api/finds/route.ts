import {
  openPendingFinds,
  parseFindItems,
  readFinds,
  storeFinds,
} from "@/lib/reader-server";
import {
  convexForRequest,
  errorResponse,
  readJson,
} from "@/lib/convex-request";

export const maxDuration = 60;

export async function GET(request: Request): Promise<Response> {
  try {
    const convex = await convexForRequest(request);
    return Response.json(await readFinds(convex));
  } catch (error) {
    return errorResponse(error, "Could not load finds.");
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const convex = await convexForRequest(request);
    const items = parseFindItems(await readJson(request));
    if (items) {
      const stored = await storeFinds(convex, items);
      return Response.json(stored, { status: 201 });
    }
    return Response.json(await openPendingFinds(convex));
  } catch (error) {
    return errorResponse(error, "Could not open those articles.");
  }
}
