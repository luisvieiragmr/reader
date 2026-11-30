import { readArticle } from "@/lib/reader-server";
import { convexForRequest, errorResponse } from "@/lib/convex-request";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { id } = await params;
    const convex = await convexForRequest(request);
    const article = await readArticle(convex, id);
    if (!article) {
      return Response.json({ error: "Article not found." }, { status: 404 });
    }
    return Response.json(article);
  } catch (error) {
    return errorResponse(error, "Could not load that article.");
  }
}
