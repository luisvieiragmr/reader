import { copyFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";

const target = process.argv[2];
if (!target) throw new Error("Pass the Reader origin as the first argument.");
const { origin, protocol, hostname } = new URL(target);
if (protocol !== "https:" && !(protocol === "http:" && hostname === "localhost")) {
  throw new Error("Use an HTTPS Reader origin or http://localhost for development.");
}

const source = new URL("./", import.meta.url);
const dist = new URL("./dist/", source);
await mkdir(dist, { recursive: true });
const manifest = JSON.parse(await readFile(new URL("manifest.json", source), "utf8"));
manifest.host_permissions = [`${protocol}//${hostname}/*`];

await Promise.all([
  writeFile(new URL("manifest.json", dist), `${JSON.stringify(manifest, null, 2)}\n`),
  writeFile(new URL("config.js", dist), `const READER_ORIGIN = ${JSON.stringify(origin)};\n`),
  copyFile(new URL("background.js", source), new URL("background.js", dist)),
  copyFile(new URL("capture-x-article.js", source), new URL("capture-x-article.js", dist)),
  cp(new URL("icons/", source), new URL("icons/", dist), { recursive: true }),
]);
console.log(`Built Safari extension for ${origin}`);
