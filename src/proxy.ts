import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

const isPublicRoute = createRouteMatcher([
  "/",
  "/landing",
  "/sign-in(.*)",
  "/sign-up(.*)",
  // OAuth discovery is public; MCP validates its own OAuth bearer token.
  "/.well-known(.*)",
  "/api/mcp(.*)",
  // Safari routes validate the connection proof or scoped save credential.
  "/api/extension/connect",
  "/api/extension/articles",
]);

const isReaderApi = createRouteMatcher([
  "/api/search",
  "/api/chat",
  "/api/preferences(.*)",
  "/api/engagement",
  "/api/finds(.*)",
  "/api/articles(.*)",
  "/api/magazine(.*)",
  "/api/library(.*)",
]);

export default clerkMiddleware(async (auth, req) => {
  const url = new URL(req.url);
  if (url.pathname === "/") {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.rewrite(new URL("/landing", req.url));
    }
    return;
  }
  if (url.pathname === "/saved" && url.searchParams.get("tab") === "search") {
    url.pathname = "/chat";
    url.search = "";
    return NextResponse.redirect(url);
  }
  if (isReaderApi(req)) {
    const bearer = req.headers.get("authorization")?.toLowerCase().startsWith("bearer ");
    const { userId } = bearer
      ? await auth({ acceptsToken: "oauth_token" })
      : await auth();
    if (!userId) {
      return Response.json({ error: "Not authenticated" }, { status: 401 });
    }
    return;
  }
  if (!isPublicRoute(req)) {
    const signInUrl = new URL("/sign-in", req.url);
    signInUrl.searchParams.set("redirect_url", req.url);
    await auth.protect({
      unauthenticatedUrl: signInUrl.href,
    });
  }
});

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
    "/__clerk/:path*",
  ],
};
