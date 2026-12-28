import { expect, test } from "vitest";
import {
  choosePreferredSlots,
  DISMISSED_DOMAIN_COOLDOWN_MS,
  IGNORED_DOMAIN_COOLDOWN_MS,
  NORMAL_DOMAIN_COOLDOWN_MS,
  normalizeSubject,
  parseSubject,
  selectPlannedBrief,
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

test("selectPlannedBrief rejects ephemeral toilet-seat tasks unless pinned, enforces domain cooldowns, respects mutes, and rotates formats", () => {
  const now = Date.parse("2026-11-20T12:00:00Z");

  // 1. Rejects ephemeral_task (toilet seat buying) and picks the enduring candidate instead.
  const picked = selectPlannedBrief(
    {
      candidates: [
        {
          subject: "Soft-close toilet seat materials and mounting hinges",
          domain: "bathroom-fixtures",
          intentType: "ephemeral_task",
          slot: "deepening",
          support: [1, 2],
          recommendedFormat: "deep_dive",
        },
        {
          subject: "Production error recovery in AI agent frameworks",
          domain: "ai-agents",
          intentType: "enduring_curiosity",
          slot: "deepening",
          support: [2, 3],
          recommendedFormat: "deep_dive",
        },
      ],
    },
    {
      now,
      signals,
      recentRuns: [
        {
          subject: "Postgres vacuum internals",
          domain: "databases",
          slot: "deepening",
          format: "deep_dive",
          to: now - 2 * 24 * 60 * 60 * 1000,
        },
      ],
    },
  );
  expect(picked).toEqual({
    subject: "Production error recovery in AI agent frameworks",
    domain: "ai-agents",
    slot: "deepening",
    // Rotated away from previous brief's "deep_dive" format!
    format: "debate_map",
    supportIds: ["laravel", "sdlc"],
  });

  // 2. Normal 6-day domain cooldown blocks same domain, while >6d passes.
  expect(
    selectPlannedBrief(
      {
        candidates: [
          {
            subject: "Postgres lock contention in high-write workloads",
            domain: "databases",
            intentType: "enduring_curiosity",
            slot: "deepening",
            support: [1, 2],
            recommendedFormat: "state_of_play",
          },
        ],
      },
      {
        now,
        signals,
        recentRuns: [
          {
            subject: "Postgres vacuum internals",
            domain: "databases",
            to: now - (NORMAL_DOMAIN_COOLDOWN_MS - 1000),
          },
        ],
      },
    ),
  ).toBeNull();

  // 3. Dismissed brief enforces 30-day cooldown; ignored brief enforces 14-day cooldown.
  expect(
    selectPlannedBrief(
      {
        candidates: [
          {
            subject: "New ergonomics benchmarks for desk chairs",
            domain: "office-furniture",
            intentType: "enduring_curiosity",
            slot: "deepening",
            support: [1, 2],
            recommendedFormat: "field_note",
          },
        ],
      },
      {
        now,
        signals,
        recentRuns: [
          {
            subject: "Ergonomic chair buying guide",
            domain: "office-furniture",
            feedback: "dismissed",
            to: now - (DISMISSED_DOMAIN_COOLDOWN_MS - 1000),
          },
        ],
      },
    ),
  ).toBeNull();

  expect(
    selectPlannedBrief(
      {
        candidates: [
          {
            subject: "New browser rendering engines in 2026",
            domain: "browsers",
            intentType: "enduring_curiosity",
            slot: "deepening",
            support: [1, 2],
            recommendedFormat: "field_note",
          },
        ],
      },
      {
        now,
        signals,
        recentRuns: [
          {
            subject: "Servo layout performance",
            domain: "browsers",
            ignored: true,
            to: now - (IGNORED_DOMAIN_COOLDOWN_MS - 1000),
          },
        ],
      },
    ),
  ).toBeNull();

  // 4. Muted topics are always rejected.
  expect(
    selectPlannedBrief(
      {
        candidates: [
          {
            subject: "Crypto staking yields across L2 rollups",
            domain: "crypto",
            intentType: "enduring_curiosity",
            slot: "topic_radar",
            support: [],
            recommendedFormat: "state_of_play",
          },
        ],
      },
      {
        now,
        signals: [],
        manualTopics: ["AI"],
        mutedTopics: ["Crypto"],
      },
    ),
  ).toBeNull();
});

test("choosePreferredSlots rotates away from consecutive deepening runs toward under-represented slots", () => {
  const now = Date.parse("2026-11-20T12:00:00Z");
  const slots = choosePreferredSlots({
    signalCount: 4,
    topicCount: 3,
    recentRuns: [
      { subject: "A", slot: "deepening", to: now - 1000 },
      { subject: "B", slot: "deepening", to: now - 2000 },
      { subject: "C", slot: "deepening", to: now - 3000 },
    ],
  });
  expect(slots[0]).toBe("topic_radar");
  expect(slots[slots.length - 1]).toBe("deepening");
});

test("selectPlannedBrief preserves a cleaned editorialAngle when provided", () => {
  const now = Date.parse("2026-11-20T12:00:00Z");
  const planned = selectPlannedBrief(
    {
      candidates: [
        {
          subject: "Production error recovery in AI agent frameworks",
          domain: "ai-agents",
          editorialAngle:
            "  Why idempotent replay beats exponential backoff when tool calls mutate external state.  ",
          intentType: "enduring_curiosity",
          slot: "deepening",
          support: [2, 3],
          recommendedFormat: "deep_dive",
        },
      ],
    },
    { now, signals },
  );

  expect(planned).toEqual({
    subject: "Production error recovery in AI agent frameworks",
    domain: "ai-agents",
    editorialAngle:
      "Why idempotent replay beats exponential backoff when tool calls mutate external state.",
    slot: "deepening",
    format: "deep_dive",
    supportIds: ["laravel", "sdlc"],
  });
});
