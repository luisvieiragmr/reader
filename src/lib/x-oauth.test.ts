import { createHash } from "node:crypto";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  createPkcePair,
  parseOAuthCookie,
  resolveXRedirectUri,
  serializeOAuthCookie,
  statesMatch,
  X_OAUTH_TTL_SECONDS,
} from "./x-oauth";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("X OAuth PKCE helpers", () => {
  test("creates a valid S256 PKCE code verifier and challenge", () => {
    const pair = createPkcePair();
    expect(pair.state.length).toBeGreaterThanOrEqual(32);
    expect(pair.codeVerifier.length).toBeGreaterThanOrEqual(43);
    const expected = createHash("sha256")
      .update(pair.codeVerifier)
      .digest("base64url");
    expect(pair.codeChallenge).toBe(expected);
  });

  test("serializes, parses, and expires OAuth cookies", () => {
    const now = Date.now();
    const raw = serializeOAuthCookie({
      state: "abc",
      codeVerifier: "ver",
      redirectUri: "https://queue.example.com/api/x/callback",
      createdAt: now,
    });
    expect(parseOAuthCookie(raw)).toEqual({
      state: "abc",
      codeVerifier: "ver",
      redirectUri: "https://queue.example.com/api/x/callback",
      createdAt: now,
    });

    const expired = serializeOAuthCookie({
      state: "abc",
      codeVerifier: "ver",
      redirectUri: "https://queue.example.com/api/x/callback",
      createdAt: now - (X_OAUTH_TTL_SECONDS + 10) * 1000,
    });
    expect(parseOAuthCookie(expired)).toBeNull();
    expect(parseOAuthCookie("not-valid-json")).toBeNull();
  });

  test("compares OAuth states safely", () => {
    expect(statesMatch("same-state", "same-state")).toBe(true);
    expect(statesMatch("same-state", "diff-state")).toBe(false);
    expect(statesMatch("short", "longer-state")).toBe(false);
  });

  test("resolves redirect URI from env override, forwarded headers, or request origin", () => {
    const req = new Request("http://localhost:3000/api/x/connect", {
      headers: {
        "x-forwarded-proto": "https",
        "x-forwarded-host": "queue.example.com",
      },
    });
    expect(resolveXRedirectUri(req)).toBe(
      "https://queue.example.com/api/x/callback",
    );

    const direct = new Request("http://localhost:3000/api/x/connect");
    expect(resolveXRedirectUri(direct)).toBe(
      "http://localhost:3000/api/x/callback",
    );

    vi.stubEnv("X_REDIRECT_URI", "https://custom.example.com/api/x/callback");
    expect(resolveXRedirectUri(direct)).toBe(
      "https://custom.example.com/api/x/callback",
    );
  });
});
