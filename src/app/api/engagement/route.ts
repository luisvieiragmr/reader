import { recordEngagement } from "@/lib/reader-server";
import {
  convexForRequest,
  errorResponse,
  readJson,
} from "@/lib/convex-request";

export async function POST(request: Request): Promise<Response> {
  try {
    const convex = await convexForRequest(request);
    await recordEngagement(convex, await readJson(request));
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error, "Could not record engagement.");
  }
}
