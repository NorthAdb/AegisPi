import { readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

export const STAGE2_CONSOLE_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'";

const STATIC_FILE_PATH = /^(?:[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\/)*[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/i;

export function readStaticDistFile(
  distDir: string,
  relPath: string,
): { ok: true; body: Buffer; contentType: string } | { ok: false } {
  if (!STATIC_FILE_PATH.test(relPath)) return { ok: false };
  try {
    const root = realpathSync(distDir);
    const fullPath = realpathSync(path.join(root, relPath));
    const relative = path.relative(root, fullPath);
    if (relative.startsWith("..") || path.isAbsolute(relative) || !statSync(fullPath).isFile()) {
      return { ok: false };
    }
    const ext = path.extname(relPath).toLowerCase();
    const contentType = relPath === "manifest.json" ? "application/manifest+json; charset=utf-8"
      : MIME_TYPES[ext] ?? "application/octet-stream";
    return { ok: true, body: readFileSync(fullPath), contentType };
  } catch {
    return { ok: false };
  }
}
