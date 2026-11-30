import { expect, test } from "vitest";
import {
  parseSubject,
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
  expect(parseSubject({ subject: null, support: [1, 2] }, signals)).toBeNull();
  expect(parseSubject({ subject: "AI", support: [1, 2] }, signals)).toBeNull();
});
