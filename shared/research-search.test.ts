import { beforeEach, expect, test, vi } from "vitest";
import {
  buildResearchQueryConfig,
  SYSTEM_PROMPT,
  writeResearchArticle,
  type SupportArticleContext,
} from "./research-search";

const searchMock = vi.fn();

vi.mock("exa-js", () => ({
  default: class MockExa {
    search = searchMock;
  },
}));

beforeEach(() => {
  searchMock.mockReset();
});

test("buildResearchQueryConfig preserves clean base SYSTEM_PROMPT and objective without context", () => {
  const config = buildResearchQueryConfig({
    subject: "  AI agent tool failure recovery  ",
  });
  expect(config.query).toBe("AI agent tool failure recovery");
  expect(config.systemPrompt).toBe(SYSTEM_PROMPT);
  expect(config.systemPrompt).toContain("3 to 6 organic sections");
  expect(config.systemPrompt).toContain("logical paragraphs");
  expect(config.systemPrompt).toContain("never use formulaic or boilerplate headings");
  expect(config.systemPrompt).toContain("No preamble or meta-commentary.");
  expect(config.systemPrompt).toContain("never refer to the user, the reader");
  expect(config.paragraphGuidance).toContain("Logical, well-paced paragraphs");
  expect(config.objective).toContain('"AI agent tool failure recovery"');
  expect(config.objective).not.toContain("Baseline coverage already accounted for");
  expect(config.objective).not.toMatch(/\b(?:the reader|the user|already read)\b/i);
});

test("buildResearchQueryConfig embeds baseline supportArticles, topics, and recentSubjects as silent editorial constraints", () => {
  const supportArticles: SupportArticleContext[] = [
    {
      title: "Laravel AI SDK 1.4 Lets Agents Recover From Tool Failures",
      url: "https://github.com/laravel/ai-sdk/releases/tag/v1.4.0",
      source: "GitHub",
      excerpt: "Adds structured retry policies and fallback handlers for failed tool calls.",
    },
    {
      title: "The AI-native SDLC playbook",
      url: "https://www.nytimes.com/2026/05/01/tech/ai-sdlc.html",
      source: "NYTimes",
    },
    {
      title: "Internal note without http url",
      url: "urn:reader:brief:2026-05-01",
      source: "Brief",
    },
    {
      title: "Duplicate URL entry",
      url: "https://github.com/laravel/ai-sdk/releases/tag/v1.4.0",
    },
  ];

  const config = buildResearchQueryConfig({
    subject: "Production error recovery patterns in AI agent frameworks",
    supportArticles,
    topics: ["AI agents", "Developer tools", "ai agents"],
    recentSubjects: ["AI agent evaluation benchmarks", "  "],
  });

  expect(config.objective).toContain("Baseline coverage already accounted for");
  expect(config.objective).not.toMatch(/\b(?:the reader|the user|already read)\b/i);
  expect(config.objective).toContain(
    '"Laravel AI SDK 1.4 Lets Agents Recover From Tool Failures" (GitHub — https://github.com/laravel/ai-sdk/releases/tag/v1.4.0)',
  );
  expect(config.objective).toContain(
    '"The AI-native SDLC playbook" (NYTimes — https://www.nytimes.com/2026/05/01/tech/ai-sdlc.html)',
  );
  expect(config.objective).toContain('"Internal note without http url" (Brief)');
  expect(config.objective).not.toContain("urn:reader:brief");
  expect(config.objective).not.toContain("Duplicate URL entry");
  expect(config.objective).toContain("complementary primary sources");
  expect(config.objective).toContain("AI agent evaluation benchmarks");
  expect(config.objective).toContain("AI agents, Developer tools");

  expect(config.systemPrompt.startsWith(SYSTEM_PROMPT)).toBe(true);
  expect(config.systemPrompt).toContain("Baseline coverage already accounted for");
  expect(config.systemPrompt).toContain("silent editorial constraints");
  expect(config.systemPrompt).toContain("Silently assume this baseline");
  expect(config.systemPrompt).not.toContain("Reader context");
  expect(config.systemPrompt).not.toContain("ALREADY read");
  expect(config.systemPrompt).toContain("structured retry policies");
  expect(config.systemPrompt).toContain("AI agent evaluation benchmarks");
  expect(config.systemPrompt).toContain("AI agents, Developer tools");
});

test("buildResearchQueryConfig caps objective length safely under Exa's 4096-character limit", () => {
  const supportArticles: SupportArticleContext[] = Array.from(
    { length: 20 },
    (_, index) => ({
      title: `Long article title ${index} ${"x".repeat(400)}`,
      url: `https://example.com/articles/${index}/${"y".repeat(200)}`,
      source: `Source ${index}`,
    }),
  );
  const config = buildResearchQueryConfig({
    subject: "Distributed consensus protocols",
    supportArticles,
    topics: Array.from({ length: 20 }, (_, i) => `Topic ${i}`),
    recentSubjects: Array.from({ length: 20 }, (_, i) => `Recent subject ${i}`),
  });
  expect(config.objective.length).toBeLessThanOrEqual(4000);
});

test("writeResearchArticle passes deep search config without excludeDomains and builds article", async () => {
  searchMock.mockResolvedValue({
    output: {
      content: {
        title: "Beyond Retries: How Agent Frameworks Handle Tool Failure",
        sections: [
          {
            heading: "Why naive retries break",
            paragraphs: [
              "Primary benchmarks show cascading loops [ACM](https://dl.acm.org/doi/10.1145/123).",
              "Circuit breakers isolate failing tools before context windows fill.",
            ],
          },
        ],
      },
      grounding: [
        {
          citations: [
            {
              url: "https://dl.acm.org/doi/10.1145/123",
              title: "ACM Agent Reliability Study",
            },
          ],
        },
      ],
    },
  });

  const article = await writeResearchArticle({
    apiKey: "exa-test-key",
    subject: "Agent tool failure recovery",
    supportArticles: [
      {
        title: "Laravel AI SDK 1.4",
        url: "https://github.com/laravel/ai-sdk",
        source: "GitHub",
      },
    ],
    topics: ["AI agents"],
    recentSubjects: ["AI agent sandboxes"],
  });

  expect(searchMock).toHaveBeenCalledTimes(1);
  const [query, options] = searchMock.mock.calls[0];
  expect(query).toBe("Agent tool failure recovery");
  expect(options.type).toBe("deep");
  expect(options.excludeDomains).toBeUndefined();
  expect(options.objective).toContain("https://github.com/laravel/ai-sdk");
  expect(options.systemPrompt).toContain("Laravel AI SDK 1.4");
  expect(options.systemPrompt).toContain("AI agent sandboxes");
  expect(options.outputSchema.properties.lede.type).toBe("string");
  expect(options.outputSchema.properties.sections.items.required).toEqual([
    "paragraphs",
  ]);
  expect(
    options.outputSchema.properties.sections.items.properties.paragraphs.type,
  ).toBe("array");
  expect(
    options.outputSchema.properties.sections.items.properties.paragraphs.items
      .description,
  ).toContain("no references to the user, reader, prior reading");

  expect(article.title).toBe(
    "Beyond Retries: How Agent Frameworks Handle Tool Failure",
  );
  expect(article.body).toContain(
    "Primary benchmarks show cascading loops [ACM](https://dl.acm.org/doi/10.1145/123).\n\nCircuit breakers isolate failing tools before context windows fill.",
  );
  expect(article.body).toContain(
    "- [ACM Agent Reliability Study](https://dl.acm.org/doi/10.1145/123)",
  );
});

test("writeResearchArticle throws when Exa returns no sourced article", async () => {
  searchMock.mockResolvedValue({
    output: {
      content: { title: "Unsourced", sections: [{ heading: "One", text: "Text" }] },
      grounding: [],
    },
  });

  await expect(
    writeResearchArticle({
      apiKey: "exa-test-key",
      subject: "Agent tool failure recovery",
    }),
  ).rejects.toThrow("Research returned no sourced article.");
});

test("buildResearchQueryConfig adapts systemPrompt, sectionGuidance, and objective by format and slot", () => {
  const debate = buildResearchQueryConfig({
    subject: "Microservices vs modular monoliths at scale",
    format: "debate_map",
    slot: "deepening",
  });
  expect(debate.format).toBe("debate_map");
  expect(debate.systemPrompt).toContain("competing viewpoints");
  expect(debate.systemPrompt).toContain("never use formulaic or boilerplate headings");
  expect(debate.systemPrompt).toContain("never refer to the user, the reader");
  expect(debate.objective).toContain("opposing sides");

  const radar = buildResearchQueryConfig({
    subject: "WebAssembly component model",
    format: "state_of_play",
    slot: "topic_radar",
  });
  expect(radar.format).toBe("state_of_play");
  expect(radar.systemPrompt).toContain("concretely shifted");
  expect(radar.systemPrompt).toContain("never refer to the user, the reader");
  expect(radar.objective).toContain("last 30 to 90 days");

  const fieldNote = buildResearchQueryConfig({
    subject: "Formal verification for LLM-generated patches",
    format: "field_note",
    slot: "cross_pollination",
  });
  expect(fieldNote.format).toBe("field_note");
  expect(fieldNote.systemPrompt).toContain("standalone dispatch");
  expect(fieldNote.systemPrompt).toContain("never refer to the user, the reader");
  expect(fieldNote.sectionGuidance).toContain("One to three concise organic sections");
  expect(fieldNote.paragraphGuidance).toContain("Crisp, well-paced paragraphs");
  expect(fieldNote.objective).toContain("intersection");
});

test("magazine_essay mode loosens essay structure, bans boilerplate headings, and embeds silent sibling context", async () => {
  const config = buildResearchQueryConfig({
    mode: "magazine_essay",
    format: "field_note",
    slot: "adjacent",
    subject: "Input latency and tactile feel in handheld action games",
    editorialAngle: "Explore how frame pacing and animation cancel windows shape game feel.",
    siblingPieces: [
      {
        title: "The Verification Bill",
        angle: "Code review bottlenecks under fast generation",
        headings: [
          "The bottleneck moved from writing to trusting",
          "Where sources disagree",
        ],
      },
      {
        title: "Beating optimized CUDA by 18% with ordinary Rust",
      },
    ],
  });

  expect(config.mode).toBe("magazine_essay");
  expect(config.systemPrompt).toContain("weekend magazine");
  expect(config.systemPrompt).toContain("never use formulaic or boilerplate headings");
  expect(config.systemPrompt).toContain("Where sources disagree");
  expect(config.systemPrompt).toContain("The bottleneck moved from");
  expect(config.systemPrompt).toContain("never refer to the user, the reader");
  expect(config.systemPrompt).toContain("Companion pieces already appearing in this edition");
  expect(config.systemPrompt).toContain('"The Verification Bill"');
  expect(config.systemPrompt).toContain("The bottleneck moved from writing to trusting");
  expect(config.systemPrompt).toContain("Beating optimized CUDA by 18% with ordinary Rust");
  expect(config.systemPrompt).toContain("frame pacing and animation cancel windows");
  expect(config.objective).toContain("Other articles appearing alongside this piece");
  expect(config.objective).not.toMatch(/\b(?:the reader|the user|already read)\b/i);
  expect(config.headingGuidance).toContain("Never use boilerplate headings");
  expect(config.titleGuidance).toContain("avoid repetitive");

  searchMock.mockResolvedValueOnce({
    output: {
      content: {
        title: "Sixteen Milliseconds of Grace",
        sections: [
          {
            heading: "Inside the cancel window",
            paragraphs: [
              "Frame budgets shape tactile trust [GDC Vault](https://gdcvault.com/talk/1).",
            ],
          },
        ],
      },
      grounding: [
        {
          citations: [
            {
              url: "https://gdcvault.com/talk/1",
              title: "GDC Input Feel",
            },
          ],
        },
      ],
    },
  });

  await writeResearchArticle({
    apiKey: "exa-test-key",
    mode: "magazine_essay",
    format: "deep_dive",
    subject: "Input latency in handheld games",
    editorialAngle: "Concrete mechanics of tactile responsiveness.",
  });

  const [, options] = searchMock.mock.calls[0];
  expect(options.outputSchema.properties.title.description).toContain(
    "magazine essay headline",
  );
  expect(
    options.outputSchema.properties.sections.items.properties.heading.description,
  ).toContain("Never use boilerplate headings");
});
