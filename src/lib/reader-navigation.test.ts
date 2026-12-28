import { describe, expect, test } from "vitest";
import { shouldUseHistoryBack } from "./reader-navigation";

describe("shouldUseHistoryBack", () => {
  test("uses history back when Navigation API has a prior in-app entry", () => {
    expect(
      shouldUseHistoryBack({
        navigation: {
          currentEntry: { index: 1 },
          entries: () => [
            { url: "https://queue.example/saved?tab=bookmarks" },
            { url: "https://queue.example/read/abc" },
          ],
        },
        hasInAppHistory: true,
        historyLength: 2,
        referrer: "",
        currentOrigin: "https://queue.example",
      }),
    ).toBe(true);
  });

  test("falls back when Navigation API is at the first same-origin entry", () => {
    expect(
      shouldUseHistoryBack({
        navigation: {
          currentEntry: { index: 0 },
          entries: () => [{ url: "https://queue.example/read/abc" }],
        },
        hasInAppHistory: true,
        historyLength: 4,
        referrer: "https://x.com/someone",
        currentOrigin: "https://queue.example",
      }),
    ).toBe(false);
  });

  test("falls back when the prior Navigation API entry is an auth page", () => {
    expect(
      shouldUseHistoryBack({
        navigation: {
          currentEntry: { index: 1 },
          entries: () => [
            { url: "https://queue.example/sign-in?redirect_url=%2Fread%2Fabc" },
            { url: "https://queue.example/read/abc" },
          ],
        },
        hasInAppHistory: false,
        historyLength: 2,
        referrer: "https://queue.example/sign-in",
        currentOrigin: "https://queue.example",
      }),
    ).toBe(false);
  });

  test("uses history back without Navigation API when navigated inside the app", () => {
    expect(
      shouldUseHistoryBack({
        hasInAppHistory: true,
        historyLength: 2,
        referrer: "https://google.com/",
        currentOrigin: "https://queue.example",
      }),
    ).toBe(true);
  });

  test("falls back without Navigation API on a fresh tab", () => {
    expect(
      shouldUseHistoryBack({
        hasInAppHistory: false,
        historyLength: 1,
        referrer: "",
        currentOrigin: "https://queue.example",
      }),
    ).toBe(false);
  });

  test("falls back without Navigation API when landed directly from an external referrer", () => {
    expect(
      shouldUseHistoryBack({
        hasInAppHistory: false,
        historyLength: 5,
        referrer: "https://x.com/post/123",
        currentOrigin: "https://queue.example",
      }),
    ).toBe(false);
  });

  test("falls back without Navigation API when referrer is an auth route", () => {
    expect(
      shouldUseHistoryBack({
        hasInAppHistory: false,
        historyLength: 2,
        referrer: "https://queue.example/sign-up/verify",
        currentOrigin: "https://queue.example",
      }),
    ).toBe(false);
  });

  test("uses history back without Navigation API after refreshing a navigated article", () => {
    expect(
      shouldUseHistoryBack({
        hasInAppHistory: false,
        historyLength: 3,
        referrer: "",
        currentOrigin: "https://queue.example",
      }),
    ).toBe(true);
  });
});
