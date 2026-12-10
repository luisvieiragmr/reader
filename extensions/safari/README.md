# Save to Reader for Safari on macOS

Click the Safari toolbar button to save the current public article. On first use, approve the connection in Reader, return to the article, and click again. After that, a toolbar click saves in the background. A checkmark confirms Reader saved the article. Manage or revoke connections in Reader Settings.

## X articles

Open the full article on X, then click **Save to Reader**. Both the post view (`/user/status/id`) and focus mode (`/user/article/id`) are supported. The extension waits up to eight seconds for the article body to load and stabilize, then captures its title, author, publication date, formatted text, links and images. Ordinary posts, preview cards and sign-in screens are not treated as full articles. If extraction is incomplete, the toolbar shows an error asking you to open the full article and try again.

Safari may ask you to allow access to the active X page. Capture runs only after a toolbar click, using `activeTab` and `scripting`; it sends the article content to your Reader account without copying cookies, login tokens, scripts, replies or navigation. Other websites continue to send only their URL for server extraction.

Reader validates the capture, removes unsafe markup and converts it to Markdown. Captures over 1 MiB per request or 700,000 bytes of stored Markdown are rejected without truncation. Re-saving a post updates the existing item for that URL, so an earlier empty capture can be repaired. Focus mode, Twitter host aliases and tracking parameters normalize to the X post URL; older `/i/article/id` URLs retain their separate article ID.

This change needs both the updated Reader server and a rebuilt Safari extension (version 0.2.0). An older extension receives an actionable error for X links instead of saving the server's page shell. No Convex schema or function deployment is required.

## Run locally

The Reader app and its Convex dev deployment must use the same `SAFARI_EXTENSION_SECRET`. Set a random 32-byte value encoded as hex in `.env.local` and in the matching Convex deployment. Deploy the Convex functions to that dev deployment and run `npm run dev`.

Build the extension for the app’s origin, including its port for local development.

```sh
node extensions/safari/build.mjs http://localhost:3000
```

Generate the macOS container once with Xcode installed.

```sh
xcrun safari-web-extension-converter extensions/safari/dist \
  --project-location extensions/safari/xcode \
  --app-name "Save to Reader" \
  --bundle-identifier dev.reader.save-to-reader \
  --macos-only --swift --no-open --no-prompt
```

Open the generated Xcode project, choose the macOS app scheme, and run it. Enable **Save to Reader** in Safari Settings → Extensions. For local unsigned builds, use Safari’s developer settings to allow unsigned extensions. If Safari asks for access, grant access to the Reader origin and allow access to the current article when you invoke the extension.

For distribution, build against your deployed HTTPS Reader origin and sign the macOS app and extension with your Apple Developer team. Use your own bundle identifier for distribution. After rebuilding, ensure the generated Xcode extension resources include `capture-x-article.js` and the updated manifest before running or distributing the app.

## Verification

```sh
npx vitest run extensions/safari src/lib/captured-x-article.test.ts src/app/api/extension/articles/route.test.ts convex/safari.test.ts
npx tsc --noEmit
```

The synthetic DOM fixture follows the public X article markup inspected on 2026-12-10; tests also cover the signed-in Draft.js layout. A Safari smoke test after rebuilding should save a full article from both views, retain its final paragraph and images, update the same Reader item on re-save, and show an error for a preview or denied page permission. DOM stabilization cannot prove that X has supplied every paragraph; changed or unrecognized layouts deliberately fail instead of falling back to whole-page extraction.
