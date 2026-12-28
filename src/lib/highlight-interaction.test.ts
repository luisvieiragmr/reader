import { describe, expect, test } from "vitest";
import { parseHTML } from "linkedom";
import {
  computeDockedBottomOffset,
  computeFloatingPopoverPosition,
  isTouchHighlightEnvironment,
  resolveSelectionInTargets,
} from "./highlight-interaction";

describe("isTouchHighlightEnvironment", () => {
  test("docks highlight controls on iPhone, iPad, and iPadOS desktop-mode Safari", () => {
    expect(
      isTouchHighlightEnvironment({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
        platform: "iPhone",
        maxTouchPoints: 5,
        coarsePointer: true,
      }),
    ).toBe(true);

    expect(
      isTouchHighlightEnvironment({
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
        platform: "MacIntel",
        maxTouchPoints: 5,
        coarsePointer: false,
      }),
    ).toBe(true);
  });

  test("keeps floating popover on desktop mouse/trackpad", () => {
    expect(
      isTouchHighlightEnvironment({
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
        platform: "MacIntel",
        maxTouchPoints: 0,
        coarsePointer: false,
        lastInputWasTouch: false,
      }),
    ).toBe(false);
  });

  test("docks when the interaction came from touch on hybrid devices", () => {
    expect(
      isTouchHighlightEnvironment({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36",
        platform: "Win32",
        maxTouchPoints: 10,
        coarsePointer: false,
        lastInputWasTouch: true,
      }),
    ).toBe(true);
  });
});

describe("computeFloatingPopoverPosition", () => {
  test("places popover above selection when space allows and clamps horizontally", () => {
    expect(
      computeFloatingPopoverPosition({
        anchorX: 40,
        anchorTop: 260,
        anchorBottom: 284,
        popoverWidth: 260,
        popoverHeight: 48,
        viewportWidth: 1024,
        viewportHeight: 768,
      }),
    ).toEqual({
      x: 142,
      y: 250,
      translateY: "-100%",
      placeBelow: false,
    });
  });

  test("flips popover below selection when too close to sticky header", () => {
    expect(
      computeFloatingPopoverPosition({
        anchorX: 500,
        anchorTop: 95,
        anchorBottom: 118,
        popoverWidth: 260,
        popoverHeight: 48,
        viewportWidth: 1024,
        viewportHeight: 768,
      }),
    ).toEqual({
      x: 500,
      y: 128,
      translateY: "0%",
      placeBelow: true,
    });
  });
});

describe("computeDockedBottomOffset", () => {
  test("returns extra bottom offset when visualViewport is raised or zoomed", () => {
    expect(
      computeDockedBottomOffset({
        innerHeight: 844,
        visualViewport: { offsetTop: 0, height: 780 },
      }),
    ).toBe(64);
    expect(
      computeDockedBottomOffset({
        innerHeight: 844,
        visualViewport: { offsetTop: 0, height: 844 },
      }),
    ).toBe(0);
    expect(
      computeDockedBottomOffset({
        innerHeight: 844,
        visualViewport: null,
      }),
    ).toBe(0);
  });
});

describe("resolveSelectionInTargets", () => {
  test("matches a selection within a single magazine piece and ignores cross-piece ranges", () => {
    const { document } = parseHTML(
      `<section>
        <article id="p1"><p>First essay about quiet tools.</p></article>
        <article id="p2"><p>Second essay about print layouts.</p></article>
      </section>`,
    );
    const p1 = document.getElementById("p1") as unknown as HTMLElement;
    const p2 = document.getElementById("p2") as unknown as HTMLElement;
    const targets = [
      { key: "piece_1", element: p1 },
      { key: "piece_2", element: p2 },
    ];

    const p2Text = p2.querySelector("p")!.firstChild!;
    const singlePieceRange = {
      collapsed: false,
      startContainer: p2Text,
      startOffset: 7,
      endContainer: p2Text,
      endOffset: 18,
    } as unknown as Range;

    const matched = resolveSelectionInTargets(targets, singlePieceRange);
    expect(matched?.targetKey).toBe("piece_2");
    expect(matched?.anchor.quote).toBe("essay about");

    const p1Text = p1.querySelector("p")!.firstChild!;
    const crossPieceRange = {
      collapsed: false,
      startContainer: p1Text,
      startOffset: 0,
      endContainer: p2Text,
      endOffset: 6,
    } as unknown as Range;
    expect(resolveSelectionInTargets(targets, crossPieceRange)).toBeNull();
  });
});
