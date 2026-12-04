import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BUILT_IN_DESIGN_SYSTEM_PRESETS,
  buildSpecIrFromEvidence,
  compileDesignSystemSpec,
  contrastHex,
  DesignSystemReferencedError,
  ensureContrastPair,
  evidenceFromWebPayload,
  LoomDesignSystemStore,
} from "./index.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-ds-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    if (existsSync(d)) rmSync(d, { recursive: true, force: true });
  }
});

describe("design-system compiler, auditor & presets (v2.4)", () => {
  it("compiles all 4 official curated presets with 12/12 hard gates and 100/100 score", () => {
    expect(BUILT_IN_DESIGN_SYSTEM_PRESETS.length).toBe(4);
    for (const preset of BUILT_IN_DESIGN_SYSTEM_PRESETS) {
      const compiled = compileDesignSystemSpec(preset.ir);
      expect(compiled.audit.gates.allPassed, `Preset failed: ${preset.presetId}`).toBe(true);
      expect(compiled.audit.gates.visualizerFlatCoreOk).toBe(true);
      expect(compiled.audit.gates.proseYamlConsistentOk).toBe(true);
      expect(compiled.audit.gates.materialsCraftOk).toBe(true);
      expect(compiled.audit.lightAudit.afterPass).toBe(13);
      expect(compiled.audit.darkAudit.afterPass).toBe(13);
      expect(compiled.audit.totalScore).toBe(100);
      expect(compiled.tokensCss).toContain("--ds-primary:");
      expect(compiled.tokensCss).toContain('[data-theme="dark"]');
      expect(compiled.parsed.colors.light.primary).toBeTruthy();
      expect(compiled.parsed.colors.dark.primary).toBeTruthy();
    }
  });

  it("auto-tunes mid-luminance saturated brand colors (red/orange) to pass >= 4.5:1 WCAG AA", () => {
    const red = ensureContrastPair("#FFFFFF", "#E12D48", 4.5);
    expect(red.tuned).toBe(true);
    expect(contrastHex(red.fg, red.bg)).toBeGreaterThanOrEqual(4.5);

    const orange = ensureContrastPair("#FFFFFF", "#F16C02", 4.5);
    expect(orange.tuned).toBe(true);
    expect(contrastHex(orange.fg, orange.bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("synthesizes a 100%-passing v2.4 spec from live web DOM payload", () => {
    const evidence = evidenceFromWebPayload(
      {
        title: "Acme Cloud Console",
        url: "https://acme.example.com/dashboard",
        bodyBg: "#F5F5F7",
        backgrounds: [
          { key: "#F5F5F7", weight: 820 },
          { key: "#FFFFFF", weight: 540 },
          { key: "#2563EB", weight: 80 },
        ],
        texts: [
          { key: "#111827", weight: 400 },
          { key: "#4B5563", weight: 220 },
        ],
        ctas: [{ key: "#2563EB", weight: 60 }],
        borders: [{ key: "#E5E7EB", weight: 30 }],
        displayFonts: [{ key: "Plus Jakarta Sans", weight: 20 }],
        bodyFonts: [{ key: "Inter", weight: 40 }],
        monoFonts: [{ key: "JetBrains Mono", weight: 10 }],
        radii: { card: "16px", button: "9999px", input: "10px", image: "12px" },
        shadows: ["0 8px 24px rgba(17, 24, 39, 0.06)"],
        hasBackdropBlur: true,
        motionMs: 140,
        motionCurve: "cubic-bezier(0.2, 0, 0, 1)",
      },
      120,
    );
    const ir = buildSpecIrFromEvidence(evidence);
    const compiled = compileDesignSystemSpec(ir);
    expect(compiled.audit.gates.allPassed).toBe(true);
    expect(compiled.audit.gates.visualizerFlatCoreOk).toBe(true);
    expect(compiled.audit.lightAudit.afterPass).toBe(13);
    expect(compiled.audit.darkAudit.afterPass).toBe(13);
    expect(compiled.parsed.typography["display-md"]?.fontFamily).toBe("Plus Jakarta Sans");
  });
});

describe("LoomDesignSystemStore lifecycle", () => {
  it("seeds 4 official presets, supports import, metadata/markdown patch, rollback, export & reference-protected delete", () => {
    const dir = createTempDir();
    const store = new LoomDesignSystemStore(dir);

    const initial = store.list();
    expect(initial.assets.length).toBe(4);

    // Official presets are protected from non-force delete
    const delPreset = store.remove("preset-ethereal-mist-obsidian");
    expect(delPreset.deleted).toBe(false);
    expect(delPreset.reason).toBe("preset_protected");

    // Import markdown creates a new user asset
    const sample = store.get("preset-ethereal-mist-obsidian")!;
    const imported = store.importMarkdown({
      markdown: sample.markdown,
      name: "Custom Studio Brand",
      tags: ["自定义"],
    });
    expect(imported.id.startsWith("ds-")).toBe(true);
    expect(imported.versionCount).toBe(1);
    expect(imported.audit.gates.allPassed).toBe(true);

    // Patching name/markdown creates v2 and rollback restores v1
    const v1Id = imported.currentVersionId;
    const edited = store.patch(imported.id, {
      name: "Custom Brand Renamed",
      note: "更新品牌名称",
    })!;
    expect(edited.versionCount).toBe(2);
    expect(edited.name).toBe("Custom Brand Renamed");

    const rolled = store.rollbackVersion(imported.id, v1Id)!;
    expect(rolled.versionCount).toBe(3);
    expect(rolled.name).toBe("Ethereal Mist & Sculpted Obsidian Studio");

    // Export bundle
    const bundle = store.exportBundle(imported.id)!;
    expect(bundle.files["DESIGN.md"]).toContain("## Materials & Surface Craft");
    expect(bundle.files["tokens.css"]).toContain("--ds-primary:");
    expect(JSON.parse(bundle.files["design-tokens.json"]).color.light.primary.$value).toBe("#0C1218");

    // Reference-protected delete blocks unless forced
    expect(() => store.remove(imported.id, { referencedBy: ["canvas-node-1"] })).toThrow(
      DesignSystemReferencedError,
    );
    const forced = store.remove(imported.id, { referencedBy: ["canvas-node-1"], force: true });
    expect(forced.deleted).toBe(true);
    expect(store.get(imported.id)).toBeNull();
  });
});
