// Run from the project root with CHROMIUM_PATH set to a local Chromium executable.
// Mount the real ReaderView, intercept all networking and manually settle saves.
import { chromium } from "playwright-core";
import fs from "node:fs";
import assert from "node:assert/strict";
import { build } from "esbuild";
const bundle = await build({
  stdin: {
    contents: `
import {createRoot} from 'react-dom/client'
import {ReaderView} from './src/components/reader-view'
window.requests=[]
createRoot(document.querySelector('#root')).render(<ReaderView article={{_id:'local', title:'Example',url:'https://example.com',bodyHtml:'one **two** three one **two** three end'}}/>)
`,
    resolveDir: process.cwd(),
    loader: "tsx",
  },
  write: false,
  bundle: true,
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [
    {
      name: "fixture",
      setup(b) {
        b.onResolve(
          {
            filter:
              /^@\/(app\/actions|components\/(app-chrome|brief-visuals|chrome\/reader-side-panel))$/,
          },
          (a) => ({ path: a.path, namespace: "stub" }),
        );
        b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          contents: `
export const createHighlightAction=input=>new Promise(resolve=>window.requests.push({input,resolve}))
export function noop(){return null}
export {noop as useAppChromeOverride,noop as useAppChromeProgress,noop as BriefArticleBody,noop as BriefIntroIllustration,noop as ReaderSidePanel,noop as AppearanceControls,noop as updateHighlightAction,noop as deleteHighlightAction,noop as setBriefFeedbackAction}
`,
        }));
      },
    },
  ],
});
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  for (const mobile of [false, true]) {
    const page = await browser.newPage({
      isMobile: mobile,
      hasTouch: mobile,
      viewport: { width: mobile ? 390 : 980, height: 740 },
    });
    page.setDefaultTimeout(3500);
    page.on("pageerror", console.error);
    await page.route("**/*", (r) =>
      r.request().isNavigationRequest()
        ? r.fulfill({
            contentType: "text/html",
            body: '<meta name="viewport" content="width=device-width"><div id="root"></div>',
          })
        : r.abort(),
    );
    await page.goto("http://localhost/");
    await page.addStyleTag({
      content:
        "body{padding:900px 0}article{width:230px;font:20px/30px serif}" +
        fs
          .readFileSync("src/app/globals.css", "utf8")
          .split("/* Reader highlights */")[1]
          .split(".highlight-accent")[0],
    });
    await page.addScriptTag({
      content: "window.process={env:{}};" + bundle.outputFiles[0].text,
    });
    await page.waitForSelector("article strong");
    await page.evaluate(() => scrollTo(0, 700));
    const metrics = () =>
      page.evaluate(() => {
        let r = document.createRange();
        r.selectNodeContents(document.querySelector("article p").lastChild);
        r.setStart(r.startContainer, r.endOffset - 3);
        let { x, y } = r.getBoundingClientRect();
        return [scrollY, x, y, document.querySelector("article").offsetHeight];
      });
    const before = await metrics();
    for (const n of [1, 0]) {
      await page.evaluate((n) => {
        const el = document.querySelectorAll("strong")[n],
          r = document.createRange();
        r.setStart(el.previousSibling, el.previousSibling.length - 4);
        r.setEnd(el.nextSibling, 6);
        getSelection().removeAllRanges();
        getSelection().addRange(r);
      }, n);
      const button = page.getByRole("button", { name: "Highlight in blue" });
      if (mobile) await button.tap();
      else await button.click();
      await page.waitForFunction((count) => requests.length === count, 2 - n);
      assert.deepEqual(await metrics(), before);
      assert.equal(await page.locator("mark").count(), (2 - n) * 3);
    }
    assert.deepEqual(
      await page.evaluate(() =>
        requests.map((r) => [r.input.quote, r.input.startOffset]),
      ),
      [
        ["one two three", 14],
        ["one two three", 0],
      ],
    );
    await page.evaluate(() => {
      const range = document.createRange();
      const text = document.querySelector("article p").lastChild;
      range.setStart(text, 0);
      range.setEnd(text, text.length);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    });
    await page.evaluate(() => {
      let { input, resolve } = requests[1];
      resolve({
        highlight: {
          ...input,
          _id: "confirmed",
          updatedAt: Date.now(),
          _creationTime: Date.now(),
        },
      });
    });
    await page.waitForSelector("mark[data-highlight-id=confirmed]");
    assert.equal(await page.locator("mark").count(), 6);
    assert.equal(await page.evaluate(() => getSelection().toString()), " end");
    await page.evaluate(() => requests[0].resolve({ error: "Failed" }));
    await page.waitForSelector("[role=alert]");
    assert.equal(await page.locator("mark").count(), 3);
    assert.equal(await page.evaluate(() => getSelection().toString()), " end");
    assert.deepEqual(await metrics(), before);
    console.log("PASS", mobile, before);
  }
} finally {
  await browser.close();
}
