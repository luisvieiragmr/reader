/* global browser, READER_ORIGIN */

const busyTabs = new Set();
const actionTitle = "Save to Reader";
let connectionTask;

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function post(path, body, token) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(new URL(path, READER_ORIGIN), {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
}

async function status(tabId, state, title) {
  const icon = state === "saved" ? "saved-" : "";
  await Promise.allSettled([
    browser.action.setBadgeText({ tabId, text: state === "error" ? "!" : "" }),
    browser.action.setTitle({ tabId, title }),
    browser.action.setIcon?.({
      tabId,
      path: { 16: `icons/${icon}16.png`, 32: `icons/${icon}32.png`, 48: `icons/${icon}48.png` },
    }),
  ]);
}

async function openApproval(pending) {
  const approvalUrl = new URL("/extension/connect", READER_ORIGIN);
  approvalUrl.searchParams.set("connection", pending.connection);
  if (pending.approvalTabId !== undefined) {
    const tab = await browser.tabs.get(pending.approvalTabId).catch(() => null);
    if (tab?.url === approvalUrl.href) {
      await browser.tabs.update(tab.id, { active: true });
      return;
    }
  }
  const tab = await browser.tabs.create({ url: approvalUrl.href });
  await browser.storage.local.set({ pending: { ...pending, approvalTabId: tab.id } });
}

async function startConnection() {
  const verifier = hex(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const response = await post("/api/extension/connect", { challenge });
  if (!response.ok) throw new Error("Could not start the connection.");
  const { connection } = await response.json();
  const pending = { connection, verifier };
  await browser.storage.local.set({ pending });
  await openApproval(pending);
}

async function getCredential() {
  const { token, pending } = await browser.storage.local.get(["token", "pending"]);
  if (token) return { token };
  if (pending) {
    const { connection, verifier } = pending;
    const response = await post("/api/extension/connect", { connection, verifier });
    if (response.status === 202) {
      await openApproval(pending);
      return {};
    }
    if (response.ok) {
      const { token: credential } = await response.json();
      await browser.storage.local.set({ token: credential });
      await browser.storage.local.remove("pending");
      return { token: credential };
    }
    if (response.status !== 410) throw new Error("Could not check the connection.");
  }
  await startConnection();
  return {};
}

async function connectedCredential() {
  connectionTask ??= getCredential().finally(() => { connectionTask = undefined; });
  return connectionTask;
}

browser.action.onClicked.addListener(async (tab) => {
  const tabId = tab.id;
  if (tabId === undefined || busyTabs.has(tabId)) return;
  busyTabs.add(tabId);
  try {
    if (!tab.url || !/^https?:\/\//i.test(tab.url)) {
      await status(tabId, "error", "Open a web article to save it to Reader");
      return;
    }
    await status(tabId, "saving", "Saving to Reader");
    const { token } = await connectedCredential();
    if (!token) {
      await status(tabId, "connect", "Approve the Safari connection in Reader, then click again");
      return;
    }
    const body = { url: tab.url };
    if (/^(?:(?:www|mobile|m)\.)?(?:x|twitter)\.com$/i.test(new URL(tab.url).hostname)) {
      let results;
      try {
        results = await browser.scripting.executeScript({
          target: { tabId },
          func: globalThis.captureXArticle,
          args: [tab.url],
        });
      } catch {
        throw new Error("Allow Save to Reader access to this X page in Safari, then click again.");
      }
      const capture = results?.[0]?.result;
      if (!capture || capture.error) {
        throw new Error(capture?.error || "Open the full X article, wait for it to load, then save again.");
      }
      body.capture = capture;
      if (new TextEncoder().encode(JSON.stringify(body)).byteLength > 1024 * 1024) {
        throw new Error("This X article is too large to save.");
      }
    }
    const response = await post("/api/extension/articles", body, token);
    if (response.status === 401) {
      await browser.storage.local.remove("token");
      await status(tabId, "connect", "Click to reconnect Safari to Reader");
      return;
    }
    if (!response.ok) {
      const { error } = await response.json();
      throw new Error(error);
    }
    await status(tabId, "saved", "Saved to Reader");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Try again.";
    await status(tabId, "error", `${actionTitle} could not finish. ${message}`);
  } finally {
    busyTabs.delete(tabId);
  }
});
