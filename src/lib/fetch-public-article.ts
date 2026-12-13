import { lookup } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { ArticleSizeError, MAX_PDF_BYTES, isPdfContentType, startsWithPdf } from "./article-document";

const MAX_HTML_BYTES = 20 * 1024 * 1024;
export const PUBLIC_ARTICLE_ACCEPT_HEADER =
  "text/html,application/xhtml+xml,application/rss+xml,application/atom+xml,application/feed+json,application/xml;q=0.9,text/xml;q=0.9,application/pdf;q=0.9,*/*;q=0.8";

const privateAddresses = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10],
  ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) {
  privateAddresses.addSubnet(address, prefix);
}

export function publicArticleUrl(value: string) {
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) || url.username || url.password ||
    url.port || !url.hostname.includes(".") || url.hostname.startsWith("[") || isIP(url.hostname)
  ) {
    throw new Error("Use a public HTTP or HTTPS article URL.");
  }
  return url;
}

function requestDocument(url: URL, signal: AbortSignal): Promise<Response | URL> {
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const outgoing = request(url, {
      agent: false,
      family: 4,
      signal,
      headers: {
        accept: PUBLIC_ARTICLE_ACCEPT_HEADER,
        "user-agent": "Mozilla/5.0 (compatible; Reader/0.1)",
      },
      lookup: (hostname, _options, callback) => {
        // Validate the same address the socket will actually connect to.
        lookup(hostname, { family: 4 }, (error, address) => {
          if (error) return callback(error, "", 4);
          if (privateAddresses.check(address)) {
            return callback(new Error("Article host must resolve to a public address."), "", 4);
          }
          callback(null, address, 4);
        });
      },
    }, async (incoming) => {
      try {
        const status = incoming.statusCode ?? 502;
        if ([301, 302, 303, 307, 308].includes(status) && incoming.headers.location) {
          incoming.destroy();
          resolve(new URL(incoming.headers.location, url));
          return;
        }
        if (status < 200 || status >= 300) {
          incoming.destroy();
          reject(new Error("The publisher could not serve that article."));
          return;
        }
        const contentType = incoming.headers["content-type"] ?? "";
        let pdf = isPdfContentType(contentType);
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of incoming) {
          const bytes = Buffer.from(chunk);
          chunks.push(bytes);
          if (!pdf && size < 4 && size + bytes.length >= 4) {
            pdf = startsWithPdf(chunks.length === 1 ? bytes : Buffer.concat(chunks, 4));
          }
          size += bytes.length;
          if (size > (pdf ? MAX_PDF_BYTES : MAX_HTML_BYTES)) throw new ArticleSizeError(pdf);
        }
        resolve(new Response(Buffer.concat(chunks), {
          headers: { "content-type": contentType },
        }));
      } catch (error) {
        incoming.destroy();
        reject(error);
      }
    });
    outgoing.on("error", reject);
    outgoing.end();
  });
}

export async function fetchPublicArticle(value: string): Promise<Response> {
  const signal = AbortSignal.timeout(20_000);
  let url = publicArticleUrl(value);
  for (let hop = 0; hop <= 5; hop++) {
    const response = await requestDocument(url, signal);
    if (response instanceof Response) return response;
    url = publicArticleUrl(response.href);
  }
  throw new Error("The article redirected too many times.");
}
