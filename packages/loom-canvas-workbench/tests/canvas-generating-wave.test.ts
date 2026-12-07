import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CanvasGeneratingWave } from '../src/workbench/CanvasGeneratingWave';

const testsDir = dirname(fileURLToPath(import.meta.url));
const waveCss = readFileSync(resolve(testsDir, '../src/styles/canvas-generating-wave.css'), 'utf8');
const workbenchCss = readFileSync(resolve(testsDir, '../src/canvas-workbench.css'), 'utf8');
const outputNodeSrc = readFileSync(resolve(testsDir, '../src/workbench/CanvasOutputNode.tsx'), 'utf8');
const dataMediaSrc = readFileSync(resolve(testsDir, '../src/workbench/DataMediaCanvasNodes.tsx'), 'utf8');
const clipNodeSrc = readFileSync(resolve(testsDir, '../src/workbench/ClipCanvasNode.tsx'), 'utf8');

// 1. 0->1 create wave renders pastel ribbon, sheen, and clockwise rainbow rim without old spinner
{
  const html = renderToStaticMarkup(
    createElement(CanvasGeneratingWave, { variant: 'create', label: '正在创建卡片' }),
  );
  assert.ok(html.includes('data-wave-variant="create"'));
  assert.ok(html.includes('role="status"'));
  assert.ok(html.includes('aria-label="正在创建卡片"'));
  assert.ok(html.includes('canvas-wave-create-ribbon'));
  assert.ok(html.includes('canvas-wave-create-sheen'));
  assert.ok(html.includes('canvas-wave-revise-rim'));
  assert.ok(html.includes('canvas-wave-revise-rim-rotor'));
  assert.ok(!html.includes('basic-output-spinner'));
  assert.ok(!html.includes('image-generation-orbit'));
}

// 2. 1->N clockwise revise wave renders rotating field and perimeter rim
{
  const html = renderToStaticMarkup(
    createElement(CanvasGeneratingWave, { variant: 'revise', label: '正在修改卡片' }),
  );
  assert.ok(html.includes('data-wave-variant="revise"'));
  assert.ok(html.includes('role="status"'));
  assert.ok(html.includes('aria-label="正在修改卡片"'));
  assert.ok(html.includes('canvas-wave-revise-field'));
  assert.ok(html.includes('canvas-wave-revise-rotor'));
  assert.ok(html.includes('canvas-wave-revise-rim'));
  assert.ok(html.includes('canvas-wave-revise-rim-rotor'));
}

// 3. CSS manifest and clockwise keyframes / reduced-motion / dark mode contract
{
  assert.ok(workbenchCss.includes("@import './styles/canvas-generating-wave.css';"));
  assert.ok(waveCss.includes('@keyframes loomCanvasWaveDrift'));
  assert.ok(waveCss.includes('@keyframes loomCanvasWaveClockwise'));
  assert.ok(waveCss.includes('rotate(0deg)'));
  assert.ok(waveCss.includes('rotate(360deg)'));
  assert.ok(waveCss.includes('@media (prefers-reduced-motion: reduce)'));
  assert.ok(waveCss.includes("[data-theme='dark']"));
}

// 4. CanvasOutputFrame, CanvasOutputStatus, Table, Audio, and Clip nodes wire CanvasGeneratingWave
{
  assert.ok(outputNodeSrc.includes("state === 'generating' && hasContent"));
  assert.ok(outputNodeSrc.includes('<CanvasGeneratingWave\n          variant="revise"'));
  assert.ok(outputNodeSrc.includes('<CanvasGeneratingWave variant="create"'));
  assert.ok(dataMediaSrc.includes("import { CanvasGeneratingWave } from './CanvasGeneratingWave';"));
  assert.ok(dataMediaSrc.includes('variant={hasTableContent ? \'revise\' : \'create\'}'));
  assert.ok(dataMediaSrc.includes('variant={src ? \'revise\' : \'create\'}'));
  assert.ok(clipNodeSrc.includes("import { CanvasGeneratingWave } from './CanvasGeneratingWave';"));
  assert.ok(clipNodeSrc.includes('variant={visibleTimeline.clips.length > 0 ? \'revise\' : \'create\'}'));
}

// 5. Unified 16px card radius, 2px Obsidian ring tokens, 2x3 floating toolbar & failed state contracts
{
  const foundationCss = readFileSync(resolve(testsDir, '../src/styles/canvas-foundation.css'), 'utf8');
  const controlsCss = readFileSync(resolve(testsDir, '../src/styles/canvas-controls.css'), 'utf8');
  const mediaCss = readFileSync(resolve(testsDir, '../src/styles/canvas-media-nodes.css'), 'utf8');
  const clipCss = readFileSync(resolve(testsDir, '../src/styles/canvas-clip-node.css'), 'utf8');
  const editorsCss = readFileSync(resolve(testsDir, '../src/styles/canvas-image-editors.css'), 'utf8');
  const designSystemSrc = readFileSync(resolve(testsDir, '../src/workbench/DesignSystemCanvasNode.tsx'), 'utf8');
  const browserSrc = readFileSync(resolve(testsDir, '../src/workbench/BrowserCanvasNode.tsx'), 'utf8');

  assert.ok(foundationCss.includes('--canvas-card-radius:'));
  assert.ok(foundationCss.includes('--canvas-card-ring-color:'));
  assert.ok(foundationCss.includes('--canvas-card-selected-shadow:'));
  assert.ok(controlsCss.includes('var(--canvas-card-selected-shadow)'));
  assert.ok(!controlsCss.includes('border-radius: 22px'));
  assert.ok(mediaCss.includes('var(--canvas-card-radius)'));
  assert.ok(mediaCss.includes('var(--canvas-card-selected-shadow)'));
  assert.ok(clipCss.includes('var(--canvas-card-selected-shadow)'));
  assert.ok(!clipCss.includes('background: #111111;'));
  assert.ok(editorsCss.includes('.basic-chart-artifact-node.is-selected'));
  assert.ok(editorsCss.includes('.basic-audio-artifact-node.is-selected'));

  assert.ok(!dataMediaSrc.includes('ring-2 ring-foreground/20'));
  assert.ok(!dataMediaSrc.includes('bg-[#f8f9fb]'));
  assert.ok(dataMediaSrc.includes('<CanvasFailedState'));
  assert.ok(dataMediaSrc.includes('<CanvasNodeSourceHandle'));
  assert.ok(dataMediaSrc.includes('<CanvasEditableTitle'));
  assert.ok(clipNodeSrc.includes('<CanvasFailedState'));
  assert.ok(designSystemSrc.includes('<CanvasSaveAssetButton'));
  assert.ok(designSystemSrc.includes('onRenameTitle='));
  assert.ok(!designSystemSrc.includes('borderRadius: 22'));
  assert.ok(browserSrc.includes('<CanvasSaveAssetButton'));
  assert.ok(browserSrc.includes('onRenameTitle='));

  // 6. Storyboard linked-shots popover width/overflow & stack card single-ring contract
  const genCss = readFileSync(resolve(testsDir, '../src/styles/canvas-generation-nodes.css'), 'utf8');
  assert.ok(foundationCss.includes(':where(.canvas-workbench.canvas-workbench-portal)'));
  assert.ok(controlsCss.includes('grid-template-columns: minmax(0, 1fr);'));
  assert.ok(controlsCss.includes('.storyboard-assets-popover:has(.storyboard-asset-relations-editor)'));
  assert.ok(!editorsCss.includes('.storyboard-image-stack.is-selected'));
  assert.ok(genCss.includes('.canvas-workbench .node-inner > .node-drag-surface'));

  // 7. Selected storyboard wheel scroll, video focus outline suppression, and left-aligned clip preview
  const xyFlowSrc = readFileSync(resolve(testsDir, '../src/workbench/XyFlowCanvas.tsx'), 'utf8');
  const videoCss = readFileSync(resolve(testsDir, '../src/styles/canvas-video-node.css'), 'utf8');
  assert.ok(xyFlowSrc.includes('preventScrolling={false}'));
  assert.ok(videoCss.includes('.video-node-interaction-layer:focus'));
  assert.ok(clipCss.includes('left: 0;'));
}

console.log('canvas-generating-wave.test.ts passed');
