// @vitest-environment node
import { parseHTML } from "linkedom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { setFindVoteAction } from "@/app/actions";
import { FindFeedback } from "./find-feedback";

vi.mock("@/app/actions", () => ({ setFindVoteAction: vi.fn() }));

test("Find controls let the reader switch, undo and recover from failed votes", async () => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = window.document.querySelector("main")!;
  const root = createRoot(container);
  const save = vi.mocked(setFindVoteAction);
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

test("Find controls ignore duplicate clicks while pending, roll back on throw, and clear errors when findId changes", async () => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = window.document.querySelector("main")!;
  const root = createRoot(container);
  const save = vi.mocked(setFindVoteAction);
  save.mockReset();

  let rejectVote!: (reason?: unknown) => void;
  save.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectVote = reject;
      }),
  );

  try {
    await act(async () =>
      root.render(<FindFeedback findId="find-1" title="First essay" overlay />),
    );
    const [up, down] = container.querySelectorAll("button");

    await act(async () => {
      up.click();
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(up.getAttribute("aria-disabled")).toBe("true");
    expect(up.getAttribute("aria-pressed")).toBe("true");

    // Second click while in-flight is ignored.
    await act(async () => {
      down.click();
    });
    expect(save).toHaveBeenCalledTimes(1);

    // Network throw rolls back selection and shows wrappable overlay alert.
    await act(async () => {
      rejectVote(new Error("Network error"));
    });
    expect(up.getAttribute("aria-pressed")).toBe("false");
    const alert = container.querySelector('[role="alert"]');
    expect(alert).toBeTruthy();
    expect(alert?.className).not.toContain("whitespace-nowrap");

    // Switching to another findId clears the stale error banner.
    await act(async () =>
      root.render(<FindFeedback findId="find-2" title="Second essay" overlay />),
    );
    expect(container.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
