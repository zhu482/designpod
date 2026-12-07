// Copies the pre-unpacked `build/odb-server/` tree verbatim (preserving pnpm symlinks) into the
// packaged macOS `.app/Contents/Resources/odb-server/` directory so first launch skips extraction.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";

const desktopRoot = path.resolve(import.meta.dirname, "..");

export default async function afterPack(context) {
  if (context.electronPlatformName !== "darwin") return;

  const sourceDir = path.join(desktopRoot, "build", "odb-server");
  if (!existsSync(path.join(sourceDir, "manifest.json"))) return;

  const appName = `${context.packager.appInfo.productFilename}.app`;
  const targetDir = path.join(context.appOutDir, appName, "Contents", "Resources", "odb-server");
  await rm(targetDir, { recursive: true, force: true });
  try {
    // APFS clonefile (`-c`) copies ~80k files with symlinks intact in seconds when on the same volume.
    execFileSync("cp", ["-ac", sourceDir, targetDir], { stdio: "inherit" });
  } catch {
    execFileSync("cp", ["-a", sourceDir, targetDir], { stdio: "inherit" });
  }
}
