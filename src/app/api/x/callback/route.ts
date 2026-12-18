import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { api } from "../../../../../convex/_generated/api";
import { openViewer } from "@/lib/reader-server";
import {
  parseOAuthCookie,
  statesMatch,
  X_OAUTH_COOKIE,
} from "@/lib/x-oauth";

export const maxDuration = 60;

function redirectWithClearedCookie(url: URL): NextResponse {
  const response = NextResponse.redirect(url, {
    headers: { "Cache-Control": "no-store" },
  });
  response.cookies.set(X_OAUTH_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/x/callback",
    maxAge: 0,
  });
  return response;
}

export async function GET(request: NextRequest) {
  const errorParam = request.nextUrl.searchParams.get("error");
  if (errorParam) {
    return redirectWithClearedCookie(
      new URL("/settings?x_error=denied", request.url),
    );
  }

  const code = request.nextUrl.searchParams.get("code")?.trim();
  const state = request.nextUrl.searchParams.get("state")?.trim();
  const cookie = parseOAuthCookie(request.cookies.get(X_OAUTH_COOKIE)?.value);

  if (!code || !state || !cookie || !statesMatch(cookie.state, state)) {
    return redirectWithClearedCookie(
      new URL("/settings?x_error=invalid_state", request.url),
    );
  }

  const viewer = await openViewer();
  if (viewer.status !== "ready") {
    const signIn = new URL("/sign-in", request.url);
    signIn.searchParams.set("redirect_url", new URL("/settings", request.url).href);
    return redirectWithClearedCookie(signIn);
  }

  try {
    await viewer.convex.action(api.xBookmarksAction.completeConnect, {
      code,
      codeVerifier: cookie.codeVerifier,
      redirectUri: cookie.redirectUri,
    });
    revalidatePath("/settings");
    revalidatePath("/saved");
    return redirectWithClearedCookie(
      new URL("/settings?x=connected", request.url),
    );
  } catch (error) {
    console.error(
      "X OAuth callback failed",
      error instanceof Error ? error.message : "UnknownError",
    );
    return redirectWithClearedCookie(
      new URL("/settings?x_error=failed", request.url),
    );
  }
}
