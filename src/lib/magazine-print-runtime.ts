// Standalone browser code. No imports or closure state: the very same document
// must run in a srcDoc iframe and in an isolated headless Chromium page.
export const printRuntime = String.raw`
(async () => {
  const part = document.body.dataset.part;
  const host = document.getElementById("queue-print-host");
  const source = document.getElementById("queue-print-source").content;
  const all = (root, selector) => Array.from(root.querySelectorAll(selector));
  const tag = (name, cls, text) => {
    const node = document.createElement(name);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  };
  const publish = (payload) => {
    if (window.parent !== window) window.parent.postMessage(payload, "*");
  };
  const pad = (n) => String(n).padStart(2, "0");

  async function loadImages(root) {
    await Promise.all(all(root, "img").map(async (img) => {
      let timer;
      try {
        await Promise.race([img.decode(), new Promise((_, reject) => {
          timer = setTimeout(reject, 15000);
        })]);
        if (!img.naturalWidth) throw Error();
      } catch {
        if (img.closest(".p-inline-fig")) img.closest(".p-inline-fig").remove();
        else throw Error("Could not load an illustration. Retry before printing.");
      } finally {
        clearTimeout(timer);
      }
    }));
  }

  // Only display type changes size. A fixed poster that cannot hold its copy
  // goes back to normal flowing prose instead of losing the last paragraphs.
  function fit(root) {
    for (const el of all(root, "[data-fit]")) {
      let size = parseFloat(getComputedStyle(el).fontSize);
      const limit = parseFloat(getComputedStyle(el).maxHeight) || el.clientHeight;
      const full = () => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > limit + 1;
      while (size > 14 && full()) {
        size = Math.max(14, size * .96);
        el.style.fontSize = size + "px";
      }
      if (full()) {
        el.classList.add("p-wrap");
        if (full()) throw Error("A title is too long to fit the page.");
      }
    }
  }

  function displayHeader(head) {
    const title = head.querySelector("h2");
    const words = title.textContent.trim().split(/\s+/);
    title.setAttribute("aria-label", title.textContent);
    title.dataset.fit = "";
    if (head.closest(".p-poster") && words.length === 3) {
      title.replaceChildren(tag("small", "", words[0] + " "), tag("em", "", words[1] + " "), tag("strong", "", words[2]));
    } else if (words.length >= 2 && words.length <= 5) {
      title.replaceChildren(tag("em", "", words.shift() + " "), tag("strong", "", words.join(" ")));
    }
    const deck = head.querySelector(".p-piece-deck");
    if (deck) deck.dataset.fit = "";
    return deck;
  }

  function arrange(article, stage) {
    const plate = article.querySelector(".p-plate-page");
    const title = article.querySelector("h2").textContent;
    article.dataset.running = title;
    if (!plate) {
      article.dataset.layout = "type";
      return;
    }
    plate.remove();
    const image = plate.querySelector("img");
    const wide = image.naturalWidth > 1.15 * image.naturalHeight;
    const layout = article.dataset.layout;
    const lead = article.dataset.index === "0";
    const head = article.querySelector("header");
    const anchor = (first) => {
      first.id = article.id;
      article.removeAttribute("id");
      first.dataset.left = "";
    };
    if (layout === "spread" || (layout === "auto" && (wide || lead))) {
      const first = wide ? plate.cloneNode(true) : tag("section", "p-title-page");
      first.dataset.sheet = "opener";
      anchor(first);
      const deck = displayHeader(head);
      if (wide) {
        first.dataset.half = "left";
        plate.dataset.half = "right";
        if (deck) plate.append(deck);
      }
      first.append(head);
      article.before(first, plate);
      return;
    }

    const prose = article.querySelector(".p-prose");
    if (article.dataset.poster === "true" && prose.textContent.length < 1550 &&
        !article.querySelector(".p-endnotes, .mag-graphic, aside, .p-prose > :not(p)")) {
      const poster = tag("section", "p-poster p-ink-page");
      poster.dataset.sheet = "poster";
      poster.append(head.cloneNode(true), prose.cloneNode(true));
      displayHeader(poster.querySelector("header"));
      stage.append(poster);
      fit(poster);
      const footer = poster.lastElementChild.getBoundingClientRect().bottom;
      if (footer <= poster.getBoundingClientRect().bottom - 40) {
        anchor(poster);
        article.replaceWith(poster, plate);
        return;
      }
      poster.remove();
    }
    anchor(plate);
    article.before(plate);
  }

  async function paginate() {
    const stage = tag("section", "p-measure");
    host.append(stage);
    stage.append(source);
    await loadImages(stage);
    const fixed = [];
    for (const article of all(stage, ".p-feature")) arrange(article, stage);
    for (const page of Array.from(stage.children)) {
      let node = page;
      if (page.hasAttribute("data-sheet")) {
        // Only a marker participates in the text columns. Painting a full
        // spread in those columns would trigger Paged's overflow observer.
        node = tag("section", "p-marker", "·");
        node.dataset.slot = String(fixed.push(page) - 1);
        page.replaceWith(node);
      }
      if (node.previousElementSibling) {
        node.classList.add(page.hasAttribute("data-left") ? "p-left" : "p-break");
      }
    }
    source.append(...stage.children);
    stage.remove();
    const PagedNS = window.PagedModule || window.Paged;
    if (!PagedNS?.Previewer) throw Error("Paged.js failed to initialize.");
    const previewer = new PagedNS.Previewer();
    const flow = await previewer.preview(source, [
      { "queue-print.css": document.getElementById("queue-print-css").textContent }
    ], host);
    // The preview is a snapshot. Media changes during print and subsequent
    // illustration placement must never trigger a second asynchronous reflow.
    for (const page of flow.pages) page.removeListeners();
    const pages = all(host, ".pagedjs_page");
    const proof = part === "proof";
    const raw = pages.length - (proof ? 4 : 0);
    const extra = Math.ceil(Math.max(4, raw) / 4) * 4 - raw;
    const notes = () => document.getElementById("queue-note").content.firstElementChild.cloneNode(true);

    function paint(sheet, art) {
      sheet.querySelector(".pagedjs_pagebox").replaceChildren();
      art.classList.add("p-ink-page");
      sheet.append(art);
      fit(art);
    }

    let mounted = 0;
    for (const page of pages) {
      const sheet = page.querySelector(".pagedjs_sheet");
      const marker = sheet.querySelector(".p-marker");
      if (marker) {
        const art = fixed[Number(marker.dataset.slot)];
        if (!art || art.isConnected) throw Error("A full-page illustration split during pagination.");
        paint(sheet, art);
        mounted++;
      } else if (page.classList.contains("pagedjs_blank_page")) {
        paint(sheet, notes());
      }
    }
    if (mounted !== fixed.length) throw Error("A reserved page was lost during pagination.");

    // Pad the interior once, reusing the physical page shell and crop marks.
    // The four cover surfaces never enter the spine or signature calculation.
    const last = pages.find((page) => page.querySelector(".p-colophon-page"));
    if (!last) throw Error("The end of the magazine was not paginated.");
    for (let i = 0; i < extra; i++) {
      const insert = last.cloneNode(true);
      insert.removeAttribute("id");
      last.before(insert);
      paint(insert.querySelector(".pagedjs_sheet"), notes());
    }

    const final = all(host, ".pagedjs_page");
    const targets = new Map();
    for (const [index, page] of final.entries()) {
      const num = index + 1 - (proof ? 2 : 0);
      const right = index % 2 === 0;
      page.dataset.pageNumber = index + 1;
      page.classList.toggle("pagedjs_right_page", right);
      page.classList.toggle("pagedjs_left_page", !right);
      for (const target of all(page, '[id^="print-"]')) {
        if (!targets.has(target.id)) targets.set(target.id, num);
      }
      if (page.querySelector(".p-ink-page")) continue;
      const title = page.querySelector("[data-running]")?.dataset.running ||
        page.querySelector(".p-kicker")?.textContent || "Queue";
      const folio = tag("header", "p-folio");
      folio.append(tag("b", "", "Queue  /  " + document.body.dataset.issue),
        tag("b", "", title), tag("strong", "", pad(num)));
      page.querySelector(".pagedjs_sheet").append(folio);
    }
    for (const link of all(host, ".p-toc-link")) {
      const num = targets.get(link.getAttribute("href").slice(1));
      if (!num) throw Error("Missing page reference for " + link.textContent.trim());
      link.querySelector(".p-toc-page").textContent = pad(num);
    }
    await loadImages(host);
    document.documentElement.classList.add("queue-paged-settled");
    return { totalPages: final.length, rawInteriorPages: raw };
  }

  window.__QUEUE_PAGED_DONE__ = false;
  try {
    await Promise.all(Array.from(document.fonts, (face) => face.load()));
    await document.fonts.ready;
    let counts;
    if (part === "cover") {
      host.append(source);
      await loadImages(host);
      fit(host);
      document.documentElement.classList.add("queue-paged-settled");
      counts = { totalPages: 1 };
    } else counts = await paginate();
    window.__QUEUE_PAGE_COUNT__ = counts.totalPages;
    window.__QUEUE_RAW_INTERIOR__ = counts.rawInteriorPages;
    publish({ type: "queue-paged-ready", ...counts });
  } catch (error) {
    const message = error?.message || "Could not paginate the magazine.";
    window.__QUEUE_PAGED_ERROR__ = message;
    publish({ type: "queue-paged-error", error: message });
  } finally {
    window.__QUEUE_PAGED_DONE__ = true;
  }
})();
`;
