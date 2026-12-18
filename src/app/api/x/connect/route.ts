import { NextResponse, type NextRequest } from "next/server";
import { buildXAuthorizeUrl } from "../../../../../shared/x-bookmarks";
import { openViewer } from "@/lib/reader-server";
import {
  createPkcePair,
  resolveXRedirectUri,
  serializeOAuthCookie,
  X_OAUTH_COOKIE,
  X_OAUTH_TTL_SECONDS,
  xClientId,
} from "@/lib/x-oauth";

export async function GET(request: NextRequest) {
  const viewer = await openViewer();
  if (viewer.status !== "ready") {
    const signIn = new URL("/sign-in", request.url);
    signIn.searchParams.set("redirect_url", new URL("/settings", request.url).href);
    return NextResponse.redirect(signIn);
  }

  const clientId = xClientId();
  if (!clientId) {
    return NextResponse.redirect(
      new URL("/settings?x_error=unavailable", request.url),
    );
  }

  const redirectUri = resolveXRedirectUri(request);
  const { state, codeVerifier, codeChallenge } = createPkcePair();
  const authorizeUrl = buildXAuthorizeUrl({
    clientId,
    redirectUri,
    state,
    codeChallenge,
  });

  const response = NextResponse.redirect(authorizeUrl, {
    headers: { "Cache-Control": "no-store" },
  });
  response.cookies.set(
    X_OAUTH_COOKIE,
    serializeOAuthCookie({
      state,
      codeVerifier,
      redirectUri,
      createdAt: Date.now(),
    }),
    {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/api/x/callback",
      maxAge: X_OAUTH_TTL_SECONDS,
    },
  );
  return response;
}
