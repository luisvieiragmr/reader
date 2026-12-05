# Save to Reader for Safari on macOS

Click the Safari toolbar button to save the current public article. On first use, approve the connection in Reader, return to the article, and click again. After that, a toolbar click saves in the background. A checkmark confirms Reader saved the article. Manage or revoke connections in Reader Settings.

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

For distribution, build against your deployed HTTPS Reader origin and sign the macOS app and extension with your Apple Developer team. Use your own bundle identifier for distribution. The extension sends only the current tab URL to Reader, where the existing article extraction and save pipeline runs.
