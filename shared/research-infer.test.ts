import { beforeEach, expect, test, vi } from "vitest";
import { inferSubject } from "./research-infer";
import { SUBJECT_SYSTEM, type SubjectSignal } from "./research-subject";

const generateTextMock = vi.fn();

vi.mock("@ai-sdk/openai", () => ({
  createOpenAI: vi.fn(() => vi.fn((model: string) => ({ model }))),
}));

vi.mock("ai", () => ({
  generateText: (...args: unknown[]) => generateTextMock(...args),
  Output: {
    object: vi.fn((config: unknown) => config),
  },
}));

const signals: SubjectSignal[] = [
  {
    articleId: "a1",
    title: "Laravel AI SDK 1.4 Lets Agents Recover From Tool Failures",
    url: "https://laravel-news.com/ai-sdk-1-4",
    source: "Laravel News",
    kind: "finish",
    weight: 1.5,
  },
  {
    articleId: "a2",
    title: "The AI-native SDLC playbook",
    url: "https://example.com/ai-sdlc",
    source: "Example",
    kind: "save",
    weight: 3,
  },
];

beforeEach(() => {
  generateTextMock.mockReset();
});

test("inferSubject forwards recentSubjects and topics into prompt and accepts a fresh subject", async () => {
  generateTextMock.mockResolvedValue({
    output: {
      subject: "Tool failure recovery in AI-native software workflows",
      support: [1, 2],
    },
  });

  const inferred = await inferSubject({
    apiKey: "test-key",
    signals,
    recentSubjects: ["AI agent evaluation benchmarks"],
    topics: ["AI agents", "Developer tools"],
  });

  expect(inferred).toEqual({
    subject: "Tool failure recovery in AI-native software workflows",
    supportIds: ["a1", "a2"],
  });

  expect(generateTextMock).toHaveBeenCalledTimes(1);
  const callArgs = generateTextMock.mock.calls[0][0];
  expect(callArgs.system).toBe(SUBJECT_SYSTEM);
  expect(callArgs.prompt).toContain("AI agent evaluation benchmarks");
  expect(callArgs.prompt).toContain("AI agents, Developer tools");
  expect(callArgs.prompt).toContain("Laravel News");
  expect(callArgs.prompt).toContain("https://laravel-news.com/ai-sdk-1-4");
});

test("inferSubject rejects model output duplicating a recentSubject", async () => {
  generateTextMock.mockResolvedValue({
    output: {
      subject: "AI Agent Evaluation: Benchmarks!",
      support: [1, 2],
    },
  });

  const inferred = await inferSubject({
    apiKey: "test-key",
    signals,
    recentSubjects: ["AI agent evaluation benchmarks"],
  });

  expect(inferred).toBeNull();
});
