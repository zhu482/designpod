import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { indexPageMiddleware } from "./index-page";

describe("index page middleware", () => {
  it("rewrites /index.html requests and passes through other paths", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "odb-index-page-"));
    try {
      writeFileSync(path.join(dir, "index.html"), "<html><head></head></html>", "utf8");
      const mw = indexPageMiddleware(dir, (html) =>
        html.replace("</head>", '<link rel="stylesheet" href="/theme.css" /></head>'),
      );
      const headers = new Map<string, string>();
      const end = vi.fn();
      const next = vi.fn();
      mw(
        { url: "/index.html", method: "GET", headers: {} } as IncomingMessage,
        {
          setHeader: (k: string, v: string) => headers.set(k.toLowerCase(), v),
          end,
        } as unknown as ServerResponse,
        next,
      );
      expect(next).not.toHaveBeenCalled();
      expect(headers.get("content-type")).toContain("text/html");
      expect(end).toHaveBeenCalledWith(
        '<html><head><link rel="stylesheet" href="/theme.css" /></head></html>',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
