/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import { EMBEDDING_DIMENSIONS } from "../shared/content-chunker";

const embedManyMock = vi.fn();

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    embedMany: (...args: unknown[]) => embedManyMock(...args),
  };
});

const modules = import.meta.glob("./**/*.ts");

function asUser(t: ReturnType<typeof convexTest>, subject: string) {
  return t.withIdentity({
    issuer: "https://clerk.example.com",
    subject,
    tokenIdentifier: `https://clerk.example.com|${subject}`,
  });
}

/** Deterministic 1024-d semantic toy embedder keyed on domain keywords for repeatable tests. */
function toyVector(text: string): number[] {
  const lower = text.toLowerCase();
  const vec = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  const features: Array<[number, RegExp]> = [
    [0, /\bsqlite|wal|checkpoint|litestream|database|replication\b/],
    [1, /\bsandbox|firecracker|microvm|isolation|container|agent\b/],
    [2, /\btypography|serif|editorial|print|magazine|margin\b/],
    [3, /\bbrowser|servo|webkit|rendering|css|layout\b/],
    [4, /\bcompiler|ast|parser|bytecode|llvm|wasm\b/],
    [5, /\bhighlight|passage|quote|note\b/],
  ];
  let matched = false;
  for (const [axis, pattern] of features) {
    if (pattern.test(lower)) {
      vec[axis] = 1;
      matched = true;
    }
  }
  if (!matched) {
    vec[10] = 1;
  }
  const norm = Math.sqrt(vec.reduce((sum, x) => sum + x * x, 0)) || 1;
  return vec.map((x) => x / norm);
}

beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", "test-openai-key");
  embedManyMock.mockReset();
  embedManyMock.mockImplementation(
    async ({ values }: { values: string[] }) => ({
      embeddings: values.map((value) => toyVector(value)),
    }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("QMD-adapted indexing and hybrid search", () => {
  test("write hooks enqueue jobs, processUserQueue indexes chunks + related docs, and unchanged re-saves skip re-embedding", async () => {
    const t = convexTest(schema, modules);
    const userA = asUser(t, "user_a");
    const userIdA = "https://clerk.example.com|user_a";

    const article1 = await userA.mutation(api.articles.save, {
      url: "https://sqlite.example.com/wal",
      title: "SQLite Write-Ahead Logging Deep Dive",
      author: "D. Architect",
      source: "sqlite.example.com",
      imageUrl: "https://sqlite.example.com/wal-cover.png",
      publishedAt: 1_735_000_000_000,
      bodyHtml: [
        "# Architecture",
        "",
        "SQLite WAL replication streams durable frames to object storage without blocking concurrent readers.",
        "",
        "## Checkpointing",
        "",
        "Checkpoints merge frames back into the primary database file cleanly.",
      ].join("\n"),
      wordCount: 30,
    });

    const article2 = await userA.mutation(api.articles.save, {
      url: "https://db.example.com/litestream",
      title: "Continuous SQLite Replication with Litestream",
      source: "db.example.com",
      bodyHtml:
        "Litestream monitors the SQLite WAL file and continuously streams page snapshots to S3.",
      wordCount: 14,
    });

    const highlight = await userA.mutation(api.highlights.create, {
      articleId: article1,
      quote: "durable frames to object storage without blocking concurrent readers",
      startOffset: 30,
      endOffset: 96,
      color: "blue",
    });

    // Record finished engagement so provenance context includes reading state.
    await userA.mutation(api.engagement.record, {
      articleId: article1,
      opened: true,
      dwellMs: 45_000,
      maxProgress: 95,
    });

    const processed = await t.action(internal.searchAction.processUserQueue, {
      userId: userIdA,
    });
    expect(processed).toBe(3);
    expect(embedManyMock).toHaveBeenCalledTimes(3);

    // Precomputed related links work reactively without an action call and hydrate display metadata.
    const relatedToSecond = await userA.query(
      api.searchIndex.getRelatedArticles,
      { articleId: article2 },
    );
    const matchedFirst = relatedToSecond.find((r) => r.articleId === article1);
    expect(matchedFirst).toMatchObject({
      articleId: article1,
      title: "SQLite Write-Ahead Logging Deep Dive",
      url: "https://sqlite.example.com/wal",
      author: "D. Architect",
      sourceLabel: "sqlite.example.com",
      imageUrl: "https://sqlite.example.com/wal-cover.png",
      publishedAt: 1_735_000_000_000,
      wordCount: 30,
    });

    // Re-saving identical content enqueues a job, but contentHash short-circuits embedding.
    embedManyMock.mockClear();
    await userA.mutation(api.articles.save, {
      url: "https://sqlite.example.com/wal",
      title: "SQLite Write-Ahead Logging Deep Dive",
      author: "D. Architect",
      source: "sqlite.example.com",
      imageUrl: "https://sqlite.example.com/wal-cover.png",
      publishedAt: 1_735_000_000_000,
      bodyHtml: [
        "# Architecture",
        "",
        "SQLite WAL replication streams durable frames to object storage without blocking concurrent readers.",
        "",
        "## Checkpointing",
        "",
        "Checkpoints merge frames back into the primary database file cleanly.",
      ].join("\n"),
      wordCount: 30,
    });
    await t.action(internal.searchAction.processUserQueue, { userId: userIdA });
    expect(embedManyMock).not.toHaveBeenCalled();

    // Removing a highlight immediately purges its indexed chunk.
    await userA.mutation(api.highlights.remove, { id: highlight._id });
    const statusAfterDelete = await userA.query(
      api.searchIndex.libraryStatus,
      {},
    );
    expect(statusAfterDelete.indexedDocuments.saved).toBe(2);
    expect(statusAfterDelete.indexedDocuments.highlight).toBe(0);
  });

  test("hybrid search enforces strict per-user isolation, supports typed sub-queries, and returns provenance context", async () => {
    const t = convexTest(schema, modules);
    const userA = asUser(t, "user_a");
    const userB = asUser(t, "user_b");
    const userIdA = "https://clerk.example.com|user_a";
    const userIdB = "https://clerk.example.com|user_b";

    const sandboxId = await userA.mutation(api.articles.save, {
      url: "https://infra.example.com/microvms",
      title: "Isolating Agent Tools with Firecracker MicroVMs",
      author: "M. Systems",
      source: "infra.example.com",
      bodyHtml:
        "## Isolation\n\nRunning untrusted agent tool calls inside ephemeral Firecracker microVMs keeps host credentials safe.",
      wordCount: 18,
    });

    await userA.mutation(api.articles.save, {
      url: "https://print.example.com/serif",
      title: "Editorial Typography for Quiet Reading",
      source: "print.example.com",
      bodyHtml:
        "Warm serif typography and generous editorial margins reduce eye strain during long weekend reading sessions.",
      wordCount: 16,
    });

    await userB.mutation(api.articles.save, {
      url: "https://other.example.com/secret-vm",
      title: "Secret Firecracker Sandbox Notes",
      source: "other.example.com",
      bodyHtml:
        "Private Firecracker microVM agent isolation architecture belonging strictly to user B.",
      wordCount: 12,
    });

    await t.action(internal.searchAction.processUserQueue, { userId: userIdA });
    await t.action(internal.searchAction.processUserQueue, { userId: userIdB });

    const response = await userA.action(api.searchAction.search, {
      query: "Firecracker microVMs",
      searches: [
        { type: "lex", query: "Firecracker" },
        { type: "hyde", query: "ephemeral sandbox isolation for untrusted agent execution" },
      ],
      explain: true,
    });

    expect(response.usedVector).toBe(true);
    expect(response.fallbackUsed).toBe(false);
    expect(response.results.length).toBeGreaterThanOrEqual(1);
    expect(response.results[0]?.articleId).toBe(sandboxId);
    expect(response.results[0]?.context).toContain("Saved article");
    expect(response.results[0]?.context).toContain("infra.example.com");
    expect(response.results[0]?.explain).toBeDefined();
    // User A must NEVER receive User B's article.
    expect(
      response.results.every((r) => r.title !== "Secret Firecracker Sandbox Notes"),
    ).toBe(true);

    // User B cannot slice or read User A's article or related docs.
    expect(
      await userB.query(api.searchIndex.getArticleSlice, {
        articleId: sandboxId,
      }),
    ).toBeNull();
    expect(
      await userB.query(api.searchIndex.getRelatedArticles, {
        articleId: sandboxId,
      }),
    ).toEqual([]);
  });

  test("getArticleSlice supports line windowing + highlights, and magazine commissioned pieces index without duplicating article-backed pieces", async () => {
    vi.useFakeTimers();
    const t = convexTest(schema, modules);
    const userA = asUser(t, "user_a");
    const userIdA = "https://clerk.example.com|user_a";

    const savedId = await userA.mutation(api.articles.save, {
      url: "https://example.com/long",
      title: "Line Window Test",
      source: "example.com",
      bodyHtml: Array.from({ length: 12 }, (_, i) => `Line ${i + 1}: body content.`).join(
        "\n\n",
      ),
      wordCount: 48,
    });

    await userA.mutation(api.highlights.create, {
      articleId: savedId,
      quote: "Line 3: body content.",
      startOffset: 0,
      endOffset: 21,
      color: "green",
    });

    const slice = await userA.query(api.searchIndex.getArticleSlice, {
      articleId: savedId,
      fromLine: 1,
      maxLines: 5,
      includeHighlights: true,
    });
    expect(slice).not.toBeNull();
    expect(slice?.startLine).toBe(1);
    expect(slice?.endLine).toBe(5);
    expect(slice?.truncated).toBe(true);
    expect(slice?.highlights).toHaveLength(1);

    const created = await userA.mutation(api.magazine.requestIssueGeneration, {});
    await t.mutation(internal.magazine.savePieces, {
      issueId: created.issueId,
      userId: userIdA,
      pieces: [
        {
          position: 0,
          slug: "commissioned-essay",
          kind: "commissioned",
          title: "Commissioned Compiler Essay",
          bodyHtml: "Modern compilers turn AST nodes into fast bytecode and WebAssembly.",
          wordCount: 10,
        },
        {
          position: 1,
          slug: "backed-piece",
          kind: "saved",
          articleId: savedId,
          title: "Line Window Test",
          bodyHtml: "Already backed by articleId.",
          wordCount: 4,
        },
        {
          position: 2,
          slug: "marginalia",
          kind: "marginalia",
          title: "Marginalia",
          bodyHtml: "",
          wordCount: 0,
        },
      ],
    });

    await t.action(internal.searchAction.processUserQueue, { userId: userIdA });
    const status = await userA.query(api.searchIndex.libraryStatus, {});
    expect(status.indexedDocuments.magazine).toBe(1);
    expect(status.indexedDocuments.saved).toBe(1);
    expect(status.indexedDocuments.highlight).toBe(1);

    const magSearch = await userA.action(api.searchAction.search, {
      query: "WebAssembly compiler bytecode",
      collections: ["magazine"],
    });
    expect(magSearch.results).toHaveLength(1);
    expect(magSearch.results[0]?.title).toBe("Commissioned Compiler Essay");
    expect(magSearch.results[0]?.href).toContain("/magazine/1#commissioned-essay");
    vi.useRealTimers();
  });

  test("unindexed fallback returns title matches before backfill completes and backfill enqueues existing docs", async () => {
    const t = convexTest(schema, modules);
    const userA = asUser(t, "user_a");
    const userIdA = "https://clerk.example.com|user_a";

    // Insert a legacy pre-indexing article directly into DB (no job enqueued yet).
    const legacyId = await t.run(async (ctx) =>
      ctx.db.insert("articles", {
        userId: userIdA,
        url: "https://legacy.example.com/servo",
        title: "Inside the Servo Browser Engine",
        source: "legacy.example.com",
        bodyHtml: "Parallel CSS layout and rendering in the Servo browser engine.",
        wordCount: 10,
      }),
    );

    const beforeBackfill = await userA.action(api.searchAction.search, {
      query: "Servo Browser",
    });
    expect(beforeBackfill.fallbackUsed).toBe(true);
    expect(beforeBackfill.results[0]?.articleId).toBe(legacyId);

    vi.useFakeTimers();
    const enqueued = await userA.mutation(api.searchIndex.enqueueBackfill, {});
    expect(enqueued).toBe(1);
    vi.useRealTimers();

    await t.action(internal.searchAction.processUserQueue, { userId: userIdA });
    const afterBackfill = await userA.action(api.searchAction.search, {
      query: "parallel rendering CSS layout",
    });
    expect(afterBackfill.fallbackUsed).toBe(false);
    expect(afterBackfill.results[0]?.articleId).toBe(legacyId);
  });

  test("backfillAll paginates all items, backfillReport tracks counts, refreshRelatedAll populates early docs, and claimDue avoids duplicate active workers", async () => {
    const t = convexTest(schema, modules);
    const userA = asUser(t, "user_a");
    const userIdA = "https://clerk.example.com|user_a";

    const [firstId, secondId] = await t.run(async (ctx) => {
      const a1 = await ctx.db.insert("articles", {
        userId: userIdA,
        url: "https://db.example.com/wal-1",
        title: "SQLite WAL Internals",
        source: "db.example.com",
        bodyHtml: "SQLite WAL frames and checkpointing for durable database replication.",
        wordCount: 10,
      });
      const a2 = await ctx.db.insert("articles", {
        userId: userIdA,
        url: "https://db.example.com/wal-2",
        title: "Litestream SQLite Replication",
        source: "db.example.com",
        bodyHtml: "Litestream continuously replicates SQLite WAL pages to object storage.",
        wordCount: 10,
      });
      // Found articles should not be indexed.
      await ctx.db.insert("articles", {
        userId: userIdA,
        url: "https://found.example.com/ignore",
        title: "Unclaimed Find",
        source: "found.example.com",
        bodyHtml: "Should remain excluded from search backfill.",
        wordCount: 6,
        origin: "found",
      });
      return [a1, a2] as const;
    });

    vi.useFakeTimers();
    const backfilled = await t.action(internal.searchAction.backfillAll, {});
    expect(backfilled).toEqual({ users: 1, enqueued: 2 });

    // Calling backfillAll again before jobs finish must not double-enqueue active pending jobs.
    const secondPass = await t.action(internal.searchAction.backfillAll, {});
    expect(secondPass).toEqual({ users: 1, enqueued: 0 });

    // Claiming 1 job marks it processing; claimDue should skip scheduling a duplicate worker while active.
    const claimed = await t.mutation(internal.searchIndex.claimUserJobs, {
      userId: userIdA,
      limit: 1,
    });
    expect(claimed.jobs).toHaveLength(1);
    const cronScheduledWhileActive = await t.mutation(
      internal.searchIndex.claimDue,
      {},
    );
    expect(cronScheduledWhileActive).toBe(0);

    // Reset the claimed job back to pending so processUserQueue drains both cleanly.
    await t.run(async (ctx) => {
      await ctx.db.patch("indexingJobs", claimed.jobs[0]!.jobId, {
        status: "pending",
      });
    });
    vi.useRealTimers();

    await t.action(internal.searchAction.processUserQueue, { userId: userIdA });

    const report = await t.action(internal.searchAction.backfillReport, {});
    expect(report).toMatchObject({
      indexableArticles: 2,
      commissionedMagazinePieces: 0,
      highlights: 0,
      documentEmbeddings: 2,
      pendingJobs: 0,
      processingJobs: 0,
      failedJobs: 0,
    });
    expect(report.searchChunks).toBeGreaterThanOrEqual(2);

    // Refresh related links across all docs (0 OpenAI calls) so the first-indexed doc links to the second.
    embedManyMock.mockClear();
    const refreshed = await t.action(internal.searchAction.refreshRelatedAll, {});
    expect(refreshed).toEqual({ updated: 2 });
    expect(embedManyMock).not.toHaveBeenCalled();

    const relatedToFirst = await userA.query(
      api.searchIndex.getRelatedArticles,
      { articleId: firstId },
    );
    expect(relatedToFirst.some((r) => r.articleId === secondId)).toBe(true);

    // Deleting a linked article immediately hides it from getRelatedArticles.
    await t.run(async (ctx) => {
      await ctx.db.delete("articles", secondId);
    });
    const relatedAfterDelete = await userA.query(
      api.searchIndex.getRelatedArticles,
      { articleId: firstId },
    );
    expect(relatedAfterDelete.some((r) => r.articleId === secondId)).toBe(
      false,
    );
  });

  test("getRelatedArticles hydrates brief format, brief intro art, and magazine piece metadata", async () => {
    const t = convexTest(schema, modules);
    const userA = asUser(t, "user_a");
    const userIdA = "https://clerk.example.com|user_a";

    const seeded = await t.run(async (ctx) => {
      const briefArtId = await ctx.storage.store(new Blob(["brief-art"]));
      const coverArtId = await ctx.storage.store(new Blob(["issue-cover"]));

      const mainArticleId = await ctx.db.insert("articles", {
        userId: userIdA,
        url: "https://example.com/main",
        title: "Main Article",
        source: "example.com",
        wordCount: 600,
        origin: "saved",
      });

      const briefArticleId = await ctx.db.insert("articles", {
        userId: userIdA,
        url: "urn:reader:brief:1",
        title: "Deep Dive on Systems",
        source: "Research Brief",
        introArtStorageId: briefArtId,
        wordCount: 1500,
        origin: "brief",
      });

      await ctx.db.insert("researchRuns", {
        userId: userIdA,
        from: 1_735_000_000_000,
        to: 1_735_050_000_000,
        status: "done",
        subject: "Systems",
        format: "deep_dive",
        articleId: briefArticleId,
      });

      const issueId = await ctx.db.insert("magazineIssues", {
        userId: userIdA,
        issueNumber: 7,
        weekKey: "2026-W52",
        title: "Issue 07",
        dateLabel: "Dec 25",
        publishedAt: 1_735_100_000_000,
        weekStart: 1_734_500_000_000,
        weekEnd: 1_735_100_000_000,
        status: "ready",
        artStyleSlug: "bauhaus",
        artStyleName: "Bauhaus",
        artStylePrompt: "bauhaus",
        coverInk: "light",
        accentColor: "#111111",
        coverStorageId: coverArtId,
      });

      const pieceId = await ctx.db.insert("magazinePieces", {
        issueId,
        userId: userIdA,
        position: 1,
        slug: "commissioned-essay",
        kind: "commissioned",
        title: "Commissioned Essay",
        byline: "Queue Desk",
        bodyHtml: "<p>Essay body</p>",
        wordCount: 1100,
      });

      await ctx.db.insert("documentEmbeddings", {
        userId: userIdA,
        collection: "saved",
        scopeKey: `${userIdA}:saved`,
        sourceKey: `article:${mainArticleId}`,
        articleId: mainArticleId,
        title: "Main Article",
        chunkCount: 1,
        contentHash: "hash-main",
        embeddingVersion: "v1",
        embedding: new Array(1024).fill(0.01),
        indexedAt: 1_735_100_000_000,
        related: [
          {
            sourceKey: `article:${briefArticleId}`,
            collection: "brief",
            articleId: briefArticleId,
            title: "Stale Brief Title",
            score: 0.91,
          },
          {
            sourceKey: `magazinePiece:${pieceId}`,
            collection: "magazine",
            magazinePieceId: pieceId,
            magazineIssueNumber: 7,
            magazinePieceSlug: "commissioned-essay",
            title: "Commissioned Essay",
            score: 0.84,
          },
        ],
      });

      return { mainArticleId, briefArticleId, pieceId };
    });

    const related = await userA.query(api.searchIndex.getRelatedArticles, {
      articleId: seeded.mainArticleId,
    });

    expect(related).toHaveLength(2);
    expect(related[0]).toMatchObject({
      articleId: seeded.briefArticleId,
      collection: "brief",
      title: "Deep Dive on Systems",
      sourceLabel: "Research Brief",
      url: "urn:reader:brief:1",
      wordCount: 1500,
      briefFormat: "deep_dive",
    });
    expect(typeof related[0].imageUrl).toBe("string");
    expect(typeof related[0].publishedAt).toBe("number");

    expect(related[1]).toMatchObject({
      magazinePieceId: seeded.pieceId,
      magazineIssueNumber: 7,
      magazinePieceSlug: "commissioned-essay",
      collection: "magazine",
      title: "Commissioned Essay",
      sourceLabel: "Queue Issue 07",
      author: "Queue Desk",
      publishedAt: 1_735_100_000_000,
      wordCount: 1100,
    });
    expect(typeof related[1].imageUrl).toBe("string");
  });
});
