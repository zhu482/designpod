// Copies the pre-unpacked `build/designpod-server/` tree verbatim (preserving pnpm symlinks) and any
// locally staged `build/stack/.env.images.example` into the packaged macOS `.app/Contents/Resources/`,
// then normalizes Helper bundle names and ad-hoc signs unsigned local macOS bundles so macOS
// attribution and TCC permission prompts display DesignPod instead of "Electron".
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, rm, symlink } from "node:fs/promises";
import path from "node:path";

const desktopRoot = path.resolve(import.meta.dirname, "..");

function execStdout(cmd, args) {
  return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function needsAdhocResign(appPath) {
  if (process.env.CSC_IDENTITY_AUTO_DISCOVERY === "false") return true;
  try {
    const output = execFileSync("codesign", ["-dvv", appPath], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return output.includes("Identifier=Electron") || output.includes("Info.plist=not bound");
  } catch (error) {
    const stderr = typeof error?.stderr === "string" ? error.stderr : "";
    if (!stderr) return true;
    return stderr.includes("Identifier=Electron") || stderr.includes("Info.plist=not bound");
  }
}

async function normalizeHelperBundleNames(frameworksDir, productName) {
  if (!existsSync(frameworksDir)) return [];
  const entries = await readdir(frameworksDir, { withFileTypes: true });
  const helperApps = entries
    .filter((entry) => entry.isDirectory() && entry.name.endsWith(".app"))
    .map((entry) => path.join(frameworksDir, entry.name))
    .sort();

  for (const helperApp of helperApps) {
    const plistPath = path.join(helperApp, "Contents", "Info.plist");
    if (!existsSync(plistPath)) continue;
    try {
      const currentName = execStdout("/usr/libexec/PlistBuddy", [
        "-c",
        "Print :CFBundleName",
        plistPath,
      ]).trim();
      if (currentName.startsWith("Electron")) {
        const nextName = `${productName}${currentName.slice("Electron".length)}`;
        execFileSync("/usr/libexec/PlistBuddy", ["-c", `Set :CFBundleName ${nextName}`, plistPath]);
      }
    } catch {
      // Ignore if CFBundleName key is absent.
    }
  }
  return helperApps;
}

function adhocSignTarget(targetPath, entitlementsPath) {
  const args = ["--force", "--sign", "-"];
  if (entitlementsPath && existsSync(entitlementsPath)) {
    args.push("--entitlements", entitlementsPath);
  }
  args.push(targetPath);
  execFileSync("codesign", args, { stdio: "inherit" });
}

export default async function afterPack(context) {
  if (context.electronPlatformName !== "darwin") return;

  const productName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${productName}.app`);
  const resourcesDir = path.join(appPath, "Contents", "Resources");

  // Drop wrong-architecture unpacked koffi binaries on single-arch macOS builds (1=x64, 3=arm64).
  const unpackedKoromix = path.join(resourcesDir, "app.asar.unpacked", "node_modules", "@koromix");
  if (context.arch === 3) {
    await rm(path.join(unpackedKoromix, "koffi-darwin-x64"), { recursive: true, force: true });
  } else if (context.arch === 1) {
    await rm(path.join(unpackedKoromix, "koffi-darwin-arm64"), { recursive: true, force: true });
  }

  const sourceDir = path.join(desktopRoot, "build", "designpod-server");
  await rm(path.join(resourcesDir, "odb-server"), { recursive: true, force: true });
  if (existsSync(path.join(sourceDir, "manifest.json"))) {
    const targetDir = path.join(resourcesDir, "designpod-server");
    await rm(targetDir, { recursive: true, force: true });
    try {
      // APFS clonefile (`-c`) copies ~80k files with symlinks intact in seconds when on the same volume.
      execFileSync("cp", ["-ac", sourceDir, targetDir], { stdio: "inherit" });
    } catch {
      execFileSync("cp", ["-a", sourceDir, targetDir], { stdio: "inherit" });
    }
    // Link `designpod-server/apps/web/dist` -> `../../../web` (Contents/Resources/web) so the
    // standalone web server serves the single bundled web build with zero file duplication.
    const webDistLink = path.join(targetDir, "apps", "web", "dist");
    if (!existsSync(webDistLink) && existsSync(path.join(resourcesDir, "web", "index.html"))) {
      await mkdir(path.dirname(webDistLink), { recursive: true });
      await symlink("../../../web", webDistLink);
    }
  }

  const stackEnvSource = path.join(desktopRoot, "build", "stack", ".env.images.example");
  if (existsSync(stackEnvSource)) {
    const stackTargetDir = path.join(resourcesDir, "stack");
    await mkdir(stackTargetDir, { recursive: true });
    await copyFile(stackEnvSource, path.join(stackTargetDir, ".env.images.example"));
  }

  const frameworksDir = path.join(appPath, "Contents", "Frameworks");
  const helperApps = await normalizeHelperBundleNames(frameworksDir, productName);

  if (needsAdhocResign(appPath)) {
    const entitlementsPath = path.join(desktopRoot, "assets", "entitlements.mac.plist");
    for (const relHelperBin of ["speech/designpod-speech", "ocr/designpod-ocr"]) {
      const binPath = path.join(resourcesDir, relHelperBin);
      if (existsSync(binPath)) adhocSignTarget(binPath);
    }
    for (const helperApp of helperApps) {
      adhocSignTarget(helperApp, entitlementsPath);
    }
    adhocSignTarget(appPath, entitlementsPath);
    console.log(`Ad-hoc signed ${productName}.app (bound Info.plist)`);
  }
}
