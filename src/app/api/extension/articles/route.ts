import { api } from "../../../../../convex/_generated/api";
import { HttpError } from "@/lib/convex-request";
import { ArticleSizeError } from "@/lib/article-document";
import { extractArticle } from "@/lib/extract-article";
import { fetchPublicArticle, publicArticleUrl } from "@/lib/fetch-public-article";
import {
  bridgeKey, hashProof, proofPattern, readSafariJson, safariConvex, safariError, safariResponse,
} from "@/lib/safari-connection";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token || !proofPattern.test(token)) throw new HttpError("Connect Safari to Reader.", 401);

    const body = await readSafariJson(request);
    if (typeof body.url !== "string" || body.url.length > 8192) {
      throw new HttpError("Use a public HTTP or HTTPS article URL.", 400);
    }
    let url: URL;
    try {
      url = publicArticleUrl(body.url);
    } catch {
      throw new HttpError("Use a public HTTP or HTTPS article URL.", 400);
    }

    const convex = safariConvex();
    const credentials = { bridgeKey: bridgeKey(), credentialHash: hashProof(token) };
    const status = await convex.mutation(api.safari.beginSave, credentials);
    if (status === "unauthorized") throw new HttpError("Connect Safari to Reader.", 401);
    if (status === "limited") throw new HttpError("Too many saves. Try again in a minute.", 429);

    const article = await extractArticle(url.href, fetchPublicArticle).catch((error: unknown) => {
      if (error instanceof ArticleSizeError) throw new HttpError(error.message, 413);
      throw new HttpError("Reader could not extract this article. Try again.", 422);
    });
    const id = await convex.mutation(api.safari.finishSave, { ...credentials, article });
    if (!id) throw new HttpError("Connect Safari to Reader.", 401);
    return safariResponse({ id }, 201);
  } catch (error) {
    return safariError(error);
  }
}
