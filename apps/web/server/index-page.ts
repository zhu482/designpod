import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";

/**
 * The built page, rewritten once, for `vite preview`. Runs after Vite's SPA fallback has
 * rewritten the request to `/index.html`, so it answers exactly the requests that get the app.
 */
export function indexPageMiddleware(outDir: string, rewrite: (html: string) => string) {
  const html = rewrite(readFileSync(path.join(outDir, "index.html"), "utf8"));
  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.url?.split("?", 1)[0] !== "/index.html" || req.headers["sec-fetch-dest"] === "script") {
      return next();
    }
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.setHeader("cache-control", "no-cache");
    res.end(req.method === "HEAD" ? undefined : html);
  };
}
