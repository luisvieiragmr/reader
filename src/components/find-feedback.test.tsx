// @vitest-environment node
import { parseHTML } from "linkedom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { setBriefFeedbackAction, setFindVoteAction } from "@/app/actions";
import { BriefFeedback, FindFeedback, useFindVote } from "./find-feedback";

vi.mock("@/app/actions", () => ({
  setBriefFeedbackAction: vi.fn(),
  setFindVoteAction: vi.fn(),
}));

test("Find controls let the reader switch, undo and recover from failed votes", async () => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = window.document.querySelector("main")!;
  const root = createRoot(container);
  const save = vi.mocked(setFindVoteAction);
  save.mockReset();
  function render(vote?: "up" | "down") {
    root.render(<FindFeedback findId="abc" title="Film criticism" vote={vote} />);
  }
  try {
    await act(async () => render("up"));
    const [up, down] = container.querySelectorAll("button");
    expect(up.getAttribute("aria-pressed")).toBe("true");
    save.mockImplementationOnce(async () => {
      render("down");
      return { ok: true };
    });
    await act(async () => down.click());
    expect(save).toHaveBeenLastCalledWith("abc", "down");
    expect(up.getAttribute("aria-pressed")).toBe("false");
    expect(down.getAttribute("aria-pressed")).toBe("true");
    save.mockResolvedValueOnce({ error: "Failed" });
    await act(async () => down.click());
    expect(save).toHaveBeenLastCalledWith("abc", null);
    expect(down.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    save.mockImplementationOnce(async () => {
      render();
      return { ok: true };
    });
    await act(async () => down.click());
    expect(down.getAttribute("aria-pressed")).toBe("false");
    expect(container.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

test("Shared top and bottom reader controls stay in sync, deduplicate in-flight clicks, scope errors, and clear on findId change", async () => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = window.document.querySelector("main")!;
  const root = createRoot(container);
  const save = vi.mocked(setFindVoteAction);
  save.mockReset();

  function PairedControls({
    findId,
    title,
    vote,
  }: {
    findId: string;
    title: string;
    vote?: "up" | "down";
  }) {
    const controller = useFindVote(findId, vote);
    return (
      <>
        <section data-placement="top">
          <FindFeedback
            findId={findId}
            title={title}
            vote={vote}
            controller={controller}
            source="top"
          />
        </section>
        <section data-placement="bottom">
          <FindFeedback
            findId={findId}
            title={title}
            vote={vote}
            controller={controller}
            source="bottom"
          />
        </section>
      </>
    );
  }

  let rejectVote!: (reason?: unknown) => void;
  save.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectVote = reject;
      }),
  );

  try {
    await act(async () =>
      root.render(<PairedControls findId="find-1" title="First essay" />),
    );
    const topSection = container.querySelector('[data-placement="top"]')!;
    const bottomSection = container.querySelector('[data-placement="bottom"]')!;
    const [topUp] = topSection.querySelectorAll("button");
    const [bottomUp, bottomDown] = bottomSection.querySelectorAll("button");

    await act(async () => {
      topUp.click();
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(topUp.getAttribute("aria-disabled")).toBe("true");
    expect(topUp.getAttribute("aria-pressed")).toBe("true");
    expect(bottomUp.getAttribute("aria-disabled")).toBe("true");
    expect(bottomUp.getAttribute("aria-pressed")).toBe("true");

    // Second click on the bottom control while top vote is in-flight is ignored.
    await act(async () => {
      bottomDown.click();
    });
    expect(save).toHaveBeenCalledTimes(1);

    // Network throw rolls back both controls and shows the error only on the clicked control.
    await act(async () => {
      rejectVote(new Error("Network error"));
    });
    expect(topUp.getAttribute("aria-pressed")).toBe("false");
    expect(bottomUp.getAttribute("aria-pressed")).toBe("false");
    expect(topSection.querySelector('[role="alert"]')).toBeTruthy();
    expect(bottomSection.querySelector('[role="alert"]')).toBeNull();

    // Switching to another findId clears the stale error banner.
    await act(async () =>
      root.render(<PairedControls findId="find-2" title="Second essay" />),
    );
    expect(container.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

test("BriefFeedback thumbs let the reader mark helpful, switch to dismissed, undo, and recover from errors", async () => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = window.document.querySelector("main")!;
  const root = createRoot(container);
  const save = vi.mocked(setBriefFeedbackAction);
  save.mockReset();

  function render(feedback?: "helpful" | "dismissed") {
    root.render(
      <BriefFeedback
        articleId="brief-1"
        title="SQLite replication"
        feedback={feedback}
      />,
    );
  }

  try {
    await act(async () => render());
    const [up, down] = container.querySelectorAll("button");
    expect(up.getAttribute("aria-label")).toBe("More like this");
    expect(down.getAttribute("aria-label")).toBe("Less like this");
    expect(up.getAttribute("aria-pressed")).toBe("false");
    expect(down.getAttribute("aria-pressed")).toBe("false");

    save.mockImplementationOnce(async () => {
      render("helpful");
      return { ok: true };
    });
    await act(async () => up.click());
    expect(save).toHaveBeenLastCalledWith("brief-1", "helpful");
    expect(up.getAttribute("aria-pressed")).toBe("true");
    expect(down.getAttribute("aria-pressed")).toBe("false");

    save.mockImplementationOnce(async () => {
      render("dismissed");
      return { ok: true };
    });
    await act(async () => down.click());
    expect(save).toHaveBeenLastCalledWith("brief-1", "dismissed");
    expect(up.getAttribute("aria-pressed")).toBe("false");
    expect(down.getAttribute("aria-pressed")).toBe("true");

    save.mockResolvedValueOnce({ error: "Failed" });
    await act(async () => down.click());
    expect(save).toHaveBeenLastCalledWith("brief-1", null);
    expect(down.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector('[role="alert"]')).toBeTruthy();

    save.mockImplementationOnce(async () => {
      render();
      return { ok: true };
    });
    await act(async () => down.click());
    expect(save).toHaveBeenLastCalledWith("brief-1", null);
    expect(down.getAttribute("aria-pressed")).toBe("false");
    expect(container.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
