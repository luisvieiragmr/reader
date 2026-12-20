import { api } from "../../../../../convex/_generated/api";
import { HttpError } from "@/lib/convex-request";
import { ArticleSizeError } from "@/lib/article-document";
import { extractArticle } from "@/lib/extract-article";
import { extractArticleViaExa } from "@/lib/extract-article-exa";
import { fetchPublicArticle, publicArticleUrl } from "@/lib/fetch-public-article";
import { extractCapturedXArticle, MAX_SAFARI_ARTICLE_REQUEST_BYTES, OPEN_X_ARTICLE } from "@/lib/captured-x-article";
import { isXUrl } from "../../../../../shared/x-article-url";
import {
  bridgeKey, hashProof, proofPattern, readSafariJson, safariConvex, safariError, safariResponse,
} from "@/lib/safari-connection";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token || !proofPattern.test(token)) throw new HttpError("Connect Safari to Reader.", 401);

    const body = await readSafariJson(request, MAX_SAFARI_ARTICLE_REQUEST_BYTES);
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

    if (isXUrl(url) && body.capture === undefined) {
      throw new HttpError(`Update the Safari extension. ${OPEN_X_ARTICLE}`, 422);
    }
    if (!isXUrl(url) && body.capture !== undefined) {
      throw new HttpError("Page capture is only supported for X articles.", 400);
    }
    const article = isXUrl(url)
      ? extractCapturedXArticle(body.capture, url.href)
      : await extractArticle(url.href, fetchPublicArticle).catch(async (error: unknown) => {
        if (error instanceof ArticleSizeError) throw new HttpError(error.message, 413);
        const exaApiKey = process.env.EXA_API_KEY;
        if (exaApiKey) {
          const recovered = await extractArticleViaExa(url.href, exaApiKey);
          if (recovered) return recovered;
        }
        throw new HttpError("Reader could not extract this article. Try again.", 422);
      });
    const id = await convex.mutation(api.safari.finishSave, { ...credentials, article });
    if (!id) throw new HttpError("Connect Safari to Reader.", 401);
    return safariResponse({ id }, 201);
  } catch (error) {
    return safariError(error);
  }
}
