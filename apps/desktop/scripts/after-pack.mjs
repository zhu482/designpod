// Copies the pre-unpacked `build/odb-server/` tree verbatim (preserving pnpm symlinks) and any
// locally staged `build/stack/.env.images.example` into the packaged macOS `.app/Contents/Resources/`.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, rm } from "node:fs/promises";
import path from "node:path";

const desktopRoot = path.resolve(import.meta.dirname, "..");

export default async function afterPack(context) {
  if (context.electronPlatformName !== "darwin") return;

  const appName = `${context.packager.appInfo.productFilename}.app`;
  const resourcesDir = path.join(context.appOutDir, appName, "Contents", "Resources");

  const sourceDir = path.join(desktopRoot, "build", "odb-server");
  if (existsSync(path.join(sourceDir, "manifest.json"))) {
    const targetDir = path.join(resourcesDir, "odb-server");
    await rm(targetDir, { recursive: true, force: true });
    try {
      // APFS clonefile (`-c`) copies ~80k files with symlinks intact in seconds when on the same volume.
      execFileSync("cp", ["-ac", sourceDir, targetDir], { stdio: "inherit" });
    } catch {
      execFileSync("cp", ["-a", sourceDir, targetDir], { stdio: "inherit" });
    }
  }

  const stackEnvSource = path.join(desktopRoot, "build", "stack", ".env.images.example");
  if (existsSync(stackEnvSource)) {
    const stackTargetDir = path.join(resourcesDir, "stack");
    await mkdir(stackTargetDir, { recursive: true });
    await copyFile(stackEnvSource, path.join(stackTargetDir, ".env.images.example"));
  }
}
