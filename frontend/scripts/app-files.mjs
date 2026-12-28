// Serves out/ as the iPhone app does, for the tests on a computer:
//   npm run build:ios && node scripts/app-files.mjs [port]
import { createReadStream, existsSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The file for an address: the rule of ios/App/App/AppRouter.swift. Change both. */
export function appFile(pathname, exists) {
  const page = pathname.split("/").filter(Boolean).join("/");
  if (!page) return "index.html";
  if (path.posix.extname(page)) return page;
  if (exists(`${page}.html`)) return `${page}.html`;
  return page.startsWith("demo/") ? "demo/not-here.html" : "404.html";
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".txt": "text/plain", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2" };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = fileURLToPath(new URL("../out/", import.meta.url));
  const port = Number(process.argv[2] ?? 3300);
  createServer((req, res) => {
    const { pathname } = new URL(req.url ?? "/", "http://localhost");
    const file = path.join(out, appFile(decodeURIComponent(pathname), (f) => existsSync(path.join(out, f))));
    if (!file.startsWith(out) || !existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" });
    createReadStream(file).pipe(res);
  }).listen(port, "127.0.0.1", () => console.log(`the app's files: http://localhost:${port}`));
}
