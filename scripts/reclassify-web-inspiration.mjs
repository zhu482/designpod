#!/usr/bin/env node
/**
 * Normalizes UI inspiration platform/webScope placements and classifies all
 * desktop/mobile App items into the 8 canonical APP_INSPIRATION_CATEGORIES
 * using the single source of truth in @designpod/studio-engine.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const CATALOG_PATH = path.join(
  REPO_ROOT,
  "data",
  "loom-engine",
  "loom-inspiration",
  "web-inspiration",
  "web-inspiration.json",
);
const SERVICE_MODULE_PATH = path.join(
  REPO_ROOT,
  "packages",
  "loom-engine",
  "src",
  "inspiration",
  "web-inspiration-service.ts",
);

function main() {
  if (!fs.existsSync(CATALOG_PATH)) {
    throw new Error(`Catalog not found: ${CATALOG_PATH}`);
  }
  const script = `
    import fs from "node:fs";
    import { normalizeUiInspirationItem } from ${JSON.stringify(SERVICE_MODULE_PATH)};

    const catalogPath = ${JSON.stringify(CATALOG_PATH)};
    const data = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
    const items = Array.isArray(data.items) ? data.items : [];

    const byCarrier = {};
    const appCats = {};
    const sectionCats = {};
    let movedToMobile = 0;
    let movedToSection = 0;

    const updatedItems = items.map((item) => {
      const next = normalizeUiInspirationItem(item, { forceAppCategory: true });
      if (item.webScope === "b-end" && next.platform === "mobile") movedToMobile += 1;
      if (item.webScope === "b-end" && next.webScope === "section") movedToSection += 1;

      const bucketKey =
        next.platform === "mobile"
          ? "mobile"
          : next.webScope === "b-end"
            ? "web:b-end"
            : next.webScope === "section"
              ? "web:section"
              : "web:other";
      byCarrier[bucketKey] = (byCarrier[bucketKey] || 0) + 1;

      if (next.platform === "mobile" || next.webScope === "b-end") {
        appCats[next.category] = (appCats[next.category] || 0) + 1;
      } else if (next.webScope === "section") {
        sectionCats[next.category] = (sectionCats[next.category] || 0) + 1;
      }
      return next;
    });

    const nextFile = {
      ...data,
      updatedAt: new Date().toISOString(),
      items: updatedItems,
    };
    const tmp = catalogPath + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(nextFile, null, 2), "utf8");
    fs.renameSync(tmp, catalogPath);

    const sortDesc = (obj) =>
      Object.fromEntries(Object.entries(obj).sort((a, b) => b[1] - a[1]));

    console.log("Normalized " + updatedItems.length + " items (movedToMobile=" + movedToMobile + ", movedToSection=" + movedToSection + ").");
    console.log("Carrier buckets:", JSON.stringify(sortDesc(byCarrier), null, 2));
    console.log("App categories (8):", JSON.stringify(sortDesc(appCats), null, 2));
    console.log("Section categories:", JSON.stringify(sortDesc(sectionCats), null, 2));
  `;

  execFileSync("npx", ["tsx", "-e", script], {
    cwd: REPO_ROOT,
    stdio: "inherit",
  });
}

main();
