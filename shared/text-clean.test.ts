// @vitest-environment node
import { expect, test } from "vitest";
import {
  cleanDisplayText,
  cleanExcerpt,
  decodeHtmlEntities,
  formatReadTime,
  formatShortDateUtc,
  hostOf,
} from "./text-clean";

test("decodes named, decimal, and hex HTML entities without double-decoding", () => {
  expect(decodeHtmlEntities("R&amp;D 100 Awards")).toBe("R&D 100 Awards");
  expect(decodeHtmlEntities("Tom &amp;amp; Jerry")).toBe("Tom &amp; Jerry");
  expect(decodeHtmlEntities("&lt;div&gt; &quot;hi&quot; &#39;ok&#39; &apos;s&apos;")).toBe(
    `<div> "hi" 'ok' 's'`,
  );
  expect(decodeHtmlEntities("hello&nbsp;world&#x2014;now&#38;later")).toBe(
    "hello world—now&later",
  );
  expect(decodeHtmlEntities("unknown &notarealentity; stays")).toBe(
    "unknown &notarealentity; stays",
  );
});

test("cleans display text and strips zero-width word joiners", () => {
  expect(cleanDisplayText("  R&amp;D\u2060  100   Awards ")).toBe("R&D 100 Awards");
});

test("strips leading markdown bullets and decodes entities in excerpts", () => {
  expect(cleanExcerpt("* First bullet &amp; more")).toBe("First bullet & more");
  expect(cleanExcerpt("- Second bullet\n- Third bullet")).toBe(
    "Second bullet Third bullet",
  );
  expect(cleanExcerpt("• Unicode bullet item")).toBe("Unicode bullet item");
  expect(cleanExcerpt("   *   ")).toBeUndefined();
});

test("truncates long excerpts at word boundaries", () => {
  const longText =
    "OpenAI announced a new set of research updates across reasoning models, safety benchmarks, and developer tooling for enterprise teams.";
  const result = cleanExcerpt(longText, 80);
  expect(result).toBeDefined();
  expect(result!.endsWith("…")).toBe(true);
  expect(result!.length).toBeLessThanOrEqual(81);
});

test("formats host, UTC short date, and reading time", () => {
  expect(hostOf("https://www.openai.com/blog/test")).toBe("openai.com");
  expect(hostOf("not a url")).toBeUndefined();
  expect(formatShortDateUtc(Date.UTC(2026, 10, 27, 23, 30))).toBe("Nov 27");
  expect(formatReadTime(963)).toBe("5 min read");
  expect(formatReadTime(50)).toBe("1 min read");
  expect(formatReadTime(0)).toBeNull();
});
