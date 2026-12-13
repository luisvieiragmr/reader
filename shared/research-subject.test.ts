import { expect, test } from "vitest";
import {
  normalizeSubject,
  parseSubject,
  SUBJECT_SYSTEM,
  subjectPrompt,
  type SubjectSignal,
} from "./research-subject";

const signals: SubjectSignal[] = [
  {
    articleId: "node",
    title: "What's new in Node.js 27",
    excerpt: "V8 15.6,  new iterator helpers\nand a larger default heap.",
    kind: "finish",
    weight: 2.25,
  },
  {
    articleId: "laravel",
    title: "Laravel AI SDK 1.4 Lets Agents Recover From Tool Failures",
    kind: "finish",
    weight: 1.5,
  },
  {
    articleId: "sdlc",
    title: "The AI-native SDLC playbook",
    kind: "save",
    weight: 3,
  },
];

test("the prompt numbers each article with its kind and weight", () => {
  expect(subjectPrompt(signals)).toBe(
    [
      "1. [finish, weight 2.25] What's new in Node.js 27",
      "   V8 15.6, new iterator helpers and a larger default heap.",
      "2. [finish, weight 1.50] Laravel AI SDK 1.4 Lets Agents Recover From Tool Failures",
      "3. [save, weight 3.00] The AI-native SDLC playbook",
    ].join("\n"),
  );
});

test("the prompt includes optional source, url, recentSubjects, and topics", () => {
  const enriched: SubjectSignal[] = [
    {
      articleId: "node",
      title: "What's new in Node.js 27",
      source: "Node.js Blog",
      url: "https://nodejs.org/en/blog/27",
      excerpt: "V8 15.6 and a larger default heap.",
      kind: "finish",
      weight: 2.25,
    },
    {
      articleId: "laravel",
      title: "Laravel AI SDK 1.4 Lets Agents Recover From Tool Failures",
      url: "https://laravel-news.com/ai-sdk-1-4",
      kind: "save",
      weight: 3,
    },
  ];
  const prompt = subjectPrompt(enriched, {
    recentSubjects: [
      "AI agent evaluation frameworks",
      "  ai agent evaluation frameworks! ",
      "   ",
      "WebAssembly component model adoption",
    ],
    topics: ["AI agents", "  ", "JavaScript runtimes", "ai agents"],
  });
  expect(prompt).toBe(
    [
      "1. [finish, weight 2.25, Node.js Blog] What's new in Node.js 27",
      "   URL: https://nodejs.org/en/blog/27",
      "   V8 15.6 and a larger default heap.",
      "2. [save, weight 3.00] Laravel AI SDK 1.4 Lets Agents Recover From Tool Failures",
      "   URL: https://laravel-news.com/ai-sdk-1-4",
      "",
      "Recent brief subjects (do not repeat unless the recent reading clearly introduces a new angle or development):",
      "- AI agent evaluation frameworks",
      "- WebAssembly component model adoption",
      "",
      "Reader's tracked topics (secondary context for disambiguation): AI agents, JavaScript runtimes",
    ].join("\n"),
  );
});

test("empty context arrays leave subjectPrompt unchanged", () => {
  expect(
    subjectPrompt(signals, { recentSubjects: ["  "], topics: [] }),
  ).toBe(subjectPrompt(signals));
});

test("SUBJECT_SYSTEM covers recent brief anti-repetition and topic disambiguation", () => {
  expect(SUBJECT_SYSTEM).toContain("recent brief subjects");
  expect(SUBJECT_SYSTEM).toContain("new angle");
  expect(SUBJECT_SYSTEM).toContain("secondary context");
});

test("a subject needs two different supporting articles", () => {
  const subject = "How AI agents are changing application development";
  expect(parseSubject({ subject, support: [2, 3, 3] }, signals)).toEqual({
    subject,
    supportIds: ["laravel", "sdlc"],
  });
  expect(parseSubject({ subject, support: [3, 3] }, signals)).toBeNull();
  expect(parseSubject({ subject, support: [3, 9, 1.5] }, signals)).toBeNull();
});

test("a copied title, a missing subject, or a tiny phrase is refused", () => {
  expect(
    parseSubject(
      { subject: "  the ai-native   SDLC playbook ", support: [1, 3] },
      signals,
    ),
  ).toBeNull();
  expect(
    parseSubject(
      { subject: "AI native SDLC playbook", support: [1, 3] },
      signals,
    ),
  ).toBeNull();
  expect(parseSubject({ subject: null, support: [1, 2] }, signals)).toBeNull();
  expect(parseSubject({ subject: "AI", support: [1, 2] }, signals)).toBeNull();
});

test("rejects exact and near-exact normalized duplicates of recentSubjects", () => {
  const recentSubjects = [
    "AI-native SDLC workflows",
    "Node.js 27: runtime & memory changes",
    "The WebAssembly component model",
    "!!!",
  ];

  // Exact & case-insensitive match
  expect(
    parseSubject(
      { subject: "ai-native sdlc workflows", support: [2, 3] },
      signals,
      { recentSubjects },
    ),
  ).toBeNull();

  // Punctuation / hyphen / colon / & vs and / dot-collapsed variations
  expect(
    parseSubject(
      { subject: "AI native SDLC workflows!", support: [2, 3] },
      signals,
      { recentSubjects },
    ),
  ).toBeNull();
  expect(
    parseSubject(
      { subject: "Nodejs 27 — runtime and memory changes", support: [1, 2] },
      signals,
      { recentSubjects },
    ),
  ).toBeNull();

  // Leading article difference
  expect(
    parseSubject(
      { subject: "WebAssembly component model", support: [1, 2] },
      signals,
      { recentSubjects },
    ),
  ).toBeNull();

  // Distinct new angle on a previously covered area is accepted
  expect(
    parseSubject(
      {
        subject: "AI-native SDLC workflows for tool failure recovery in production",
        support: [2, 3],
      },
      signals,
      { recentSubjects },
    ),
  ).toEqual({
    subject: "AI-native SDLC workflows for tool failure recovery in production",
    supportIds: ["laravel", "sdlc"],
  });
});

test("normalizeSubject strips diacritics, punctuation, and leading articles", () => {
  expect(normalizeSubject("The Café & Résumé: 2026!")).toBe(
    "cafe and resume 2026",
  );
  expect(normalizeSubject("An AI-native's guide")).toBe("ai natives guide");
});
