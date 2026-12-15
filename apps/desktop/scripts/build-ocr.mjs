import { spawnSync } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The macOS Vision OCR helper ships as an extra resource, outside asar, so CUA can run fast
// local text recognition on sparse-accessibility windows (e.g. WeChat / Qt / Canvas apps).
// Other platforms have no helper; a Mac without Swift builds the app and OCR gracefully skips.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "native", "ocr");
const out = path.join(root, "build", "ocr");
const helper = path.join(out, "designpod-ocr");
const MACOS_TARGET = "12";

if (process.platform !== "darwin") process.exit(0);

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const slices = [];
for (const arch of ["arm64", "x86_64"]) {
  const slice = path.join(out, `designpod-ocr-${arch}`);
  const result = spawnSync(
    "xcrun",
    [
      "swiftc",
      "-O",
      "-swift-version",
      "5",
      "-target",
      `${arch}-apple-macos${MACOS_TARGET}`,
      "-framework",
      "Vision",
      "-framework",
      "ImageIO",
      path.join(source, "main.swift"),
      "-o",
      slice,
    ],
    { stdio: ["ignore", "ignore", "pipe"], encoding: "utf8" },
  );
  if (result.status === 0) slices.push(slice);
  else
    console.warn(`Skipped the ${arch} Vision OCR helper: ${result.stderr?.trim() || result.error}`);
}

if (slices.length > 0) {
  const lipo = spawnSync("xcrun", ["lipo", "-create", "-output", helper, ...slices], {
    stdio: "inherit",
  });
  if (lipo.status !== 0) process.exit(lipo.status ?? 1);
}
await Promise.all(slices.map((slice) => rm(slice, { force: true })));
