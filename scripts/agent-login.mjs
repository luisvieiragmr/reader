#!/usr/bin/env node
/**
 * Prints a one-time Clerk URL that signs the dev test user into this app.
 * Development keys only. The URL is a credential; do not commit or share it.
 *
 *   node scripts/agent-login.mjs
 *   node scripts/agent-login.mjs http://localhost:3000/settings
 */
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const env = parseEnv(path.join(root, ".env.local"));
const key = env.CLERK_SECRET_KEY;

if (!key?.startsWith("sk_test_")) {
  console.error(
    "agent-login: .env.local needs a development CLERK_SECRET_KEY (sk_test_).",
  );
  process.exit(1);
}

const email = env.AGENT_TEST_EMAIL || "reader-agent+clerk_test@example.com";
const redirect = process.argv[2] || "http://localhost:3000/";

const user = await findOrCreateUser(key, email);
const task = await clerk(key, "/agents/tasks", {
  method: "POST",
  body: {
    on_behalf_of: { user_id: user.id },
    permissions: "*",
    agent_name: "cursor-agent",
    task_description: "Sign in to verify the app in the browser",
    redirect_url: redirect,
    session_max_duration_in_seconds: 7200,
  },
});

if (typeof task.url !== "string" || !task.url) {
  console.error("agent-login: Clerk did not return a sign-in URL.");
  process.exit(1);
}

console.error(`agent-login: ${email} (${user.id})`);
process.stdout.write(`${task.url}\n`);

function parseEnv(file) {
  const env = {};
  if (!fs.existsSync(file)) {
    return env;
  }
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) {
      continue;
    }
    const index = trimmed.indexOf("=");
    const name = trimmed.slice(0, index).trim();
    env[name] = parseValue(trimmed.slice(index + 1));
  }
  return env;
}

function parseValue(raw) {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') || trimmed.startsWith("'")) {
    const quote = trimmed[0];
    const end = trimmed.indexOf(quote, 1);
    return end === -1 ? trimmed.slice(1) : trimmed.slice(1, end);
  }
  return trimmed.split(/\s+#/)[0].trim();
}

async function findOrCreateUser(secret, emailAddress) {
  const listed = await clerk(
    secret,
    `/users?email_address=${encodeURIComponent(emailAddress)}&limit=10`,
  );
  const users = Array.isArray(listed) ? listed : (listed.data ?? []);
  const existing = users.find((user) =>
    user.email_addresses?.some((item) => item.email_address === emailAddress),
  );
  if (existing) {
    return existing;
  }
  return clerk(secret, "/users", {
    method: "POST",
    body: {
      email_address: [emailAddress],
      first_name: "Reader",
      last_name: "Agent",
      skip_password_requirement: true,
    },
  });
}

async function clerk(secret, apiPath, { method = "GET", body } = {}) {
  const response = await fetch(`https://api.clerk.com/v1${apiPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }
  if (!response.ok) {
    const errors = Array.isArray(payload?.errors) ? payload.errors : [];
    const message =
      errors.map((error) => error.long_message || error.message).join("; ") ||
      `${response.status} ${response.statusText}`;
    throw new Error(`${method} ${apiPath} failed: ${message}`);
  }
  return payload;
}
