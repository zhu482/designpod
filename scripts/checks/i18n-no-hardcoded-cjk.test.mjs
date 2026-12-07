import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

/**
 * Audited non-UI CJK line baseline in `apps/web/src/{pages,components}` (legacy backend keys,
 * bilingual search keywords, language autonym, or internal LLM hiddenContext prompts).
 * Do NOT bump these counts for new UI copy — route all UI strings through Lingui (`en` source).
 */
const ALLOWED_NON_UI_CJK_LINES = {
  "apps/web/src/components/design-system/DesignSystemVisualizerCard.tsx": 5,
  "apps/web/src/components/messages/ExecutionReceiptStrip.tsx": 4,
  "apps/web/src/components/messages/LoomCanvasCardInlinePreview.tsx": 11,
  "apps/web/src/components/messages/ToolActivityDisclosure.tsx": 14,
  "apps/web/src/components/messages/ask-multimodal.ts": 3,
  "apps/web/src/pages/Shell.tsx": 29,
  "apps/web/src/pages/model-settings/AddProviderModal.tsx": 2,
  "apps/web/src/pages/model-settings/ModelSettingsOverlay.tsx": 4,
  "apps/web/src/pages/onboarding/use-onboarding-model.ts": 1,
  "apps/web/src/pages/settings/LoomWorkspaceSettingsPanels.tsx": 1,
  "apps/web/src/pages/settings/settings-nav.ts": 42,
  "apps/web/src/pages/shell/composer/canvas-focus-context.ts": 7,
  "apps/web/src/pages/shell/composer/chat-composer-area.tsx": 3,
  "apps/web/src/pages/shell/composer/loom-composer-ecosystem.ts": 58,
  "apps/web/src/pages/shell/composer/rich-inline-editor.tsx": 1,
  "apps/web/src/pages/shell/loom/LoomBotHabitsPanel.tsx": 17,
  "apps/web/src/pages/shell/loom/LoomBrowserDetailWorkspace.tsx": 1,
  "apps/web/src/pages/shell/loom/LoomCanvasStage.tsx": 6,
  "apps/web/src/pages/shell/loom/LoomInspirationConfigModal.tsx": 10,
  "apps/web/src/pages/shell/loom/LoomInspirationView.tsx": 43,
  "apps/web/src/pages/shell/loom/LoomLibraryGraphView.tsx": 5,
  "apps/web/src/pages/shell/loom/LoomWorkflowApprovalCard.tsx": 5,
  "apps/web/src/pages/shell/loom/LoomWorkflowArtifactCard.tsx": 1,
  "apps/web/src/pages/shell/loom/LoomWorkflowAssetCard.tsx": 1,
  "apps/web/src/pages/shell/loom/LoomWorkflowConditionCard.tsx": 3,
  "apps/web/src/pages/shell/loom/LoomWorkflowLlmCard.tsx": 1,
  "apps/web/src/pages/shell/loom/LoomWorkflowModelPopover.tsx": 1,
  "apps/web/src/pages/shell/loom/LoomWorkflowNotifyCard.tsx": 1,
  "apps/web/src/pages/shell/loom/LoomWorkflowTriggerCard.tsx": 34,
  "apps/web/src/pages/shell/loom/use-loom-projects.ts": 1,
  "apps/web/src/pages/space/LoomDesignAssetsView.tsx": 1,
  "packages/ui-web/src/components/ui/confirm-dialog.tsx": 1,
  "packages/ui-web/src/components/ui/error-states.tsx": 15,
  "packages/ui-web/src/components/ui/list-search-input.tsx": 1,
};

function walkSourceFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      results.push(...walkSourceFiles(full));
    } else if (
      (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
      !entry.name.includes(".test.") &&
      !entry.name.includes(".spec.")
    ) {
      results.push(full);
    }
  }
  return results;
}

function findNonUiExemptCjkLines(filePath) {
  const raw = readFileSync(filePath, "utf8");
  const withoutBlockComments = raw.replace(/\/\*[\s\S]*?\*\//g, (match) =>
    match.replace(/[^\n]/g, " "),
  );
  const hits = [];
  for (const [index, line] of withoutBlockComments.split("\n").entries()) {
    const withoutLineComment = line.replace(/\/\/.*$/, "");
    const withoutRegexes = withoutLineComment.replace(/\/(?:\\.|[^/\n])+\/[gimsuvy]*/g, "");
    if (/[\u4e00-\u9fff]/.test(withoutRegexes)) {
      hits.push({ line: index + 1, text: withoutRegexes.trim() });
    }
  }
  return hits;
}

test("web pages, components, App.tsx, routines libs, and ui-web do not introduce hardcoded CJK UI copy", () => {
  const violations = [];
  const targets = [
    path.join(root, "apps/web/src/App.tsx"),
    ...walkSourceFiles(path.join(root, "apps/web/src/pages")),
    ...walkSourceFiles(path.join(root, "apps/web/src/components")),
    ...walkSourceFiles(path.join(root, "apps/web/src/lib/routines")),
    ...walkSourceFiles(path.join(root, "packages/ui-web/src/components/ui")),
  ];
  for (const filePath of targets) {
    const rel = path.relative(root, filePath).replaceAll("\\", "/");
    const hits = findNonUiExemptCjkLines(filePath);
    const allowed = ALLOWED_NON_UI_CJK_LINES[rel] ?? 0;
    if (hits.length > allowed) {
      const sample = hits
        .slice(0, 5)
        .map((hit) => `L${hit.line}: ${hit.text}`)
        .join("; ");
      violations.push(`${rel} (${hits.length} > allowed ${allowed}): ${sample}`);
    }
  }
  assert.deepEqual(violations, []);
});

test("en and zh-CN catalogs stay synced with English source keys and complete zh-CN translations", () => {
  const parsePo = (locale) => {
    const content = readFileSync(
      path.join(root, `packages/i18n/locales/${locale}/messages.po`),
      "utf8",
    );
    const map = new Map();
    for (const block of content.trim().split(/\n\n+/)) {
      if (block.includes('msgid ""') && block.includes("Content-Type:")) continue;
      if (block.split("\n").some((line) => line.startsWith("#~"))) continue;
      const match = /msgid\s+((?:".*"\n?)+)msgstr\s+((?:".*"\n?)+)$/s.exec(block);
      if (!match) continue;
      const unquote = (raw) =>
        (raw.match(/"(?:\\.|[^"\\])*"/g) ?? []).map((part) => JSON.parse(part)).join("");
      map.set(unquote(match[1]), unquote(match[2]));
    }
    return map;
  };

  const en = parsePo("en");
  const zh = parsePo("zh-CN");
  assert.deepEqual([...zh.keys()].sort(), [...en.keys()].sort());
  for (const [msgid, msgstr] of zh.entries()) {
    assert(!/[\u4e00-\u9fff]/.test(msgid), `CJK character found in English msgid: ${msgid}`);
    assert(msgstr.trim().length > 0, `Empty zh-CN translation for: ${msgid}`);
  }
});
