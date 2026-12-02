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

// 1. 0->1 create wave renders pastel ribbon & sheen without old spinner
{
  const html = renderToStaticMarkup(
    createElement(CanvasGeneratingWave, { variant: 'create', label: '正在创建卡片' }),
  );
  assert.ok(html.includes('data-wave-variant="create"'));
  assert.ok(html.includes('role="status"'));
  assert.ok(html.includes('aria-label="正在创建卡片"'));
  assert.ok(html.includes('canvas-wave-create-ribbon'));
  assert.ok(html.includes('canvas-wave-create-sheen'));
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

// 4. CanvasOutputFrame & CanvasOutputStatus wire both create and revise variants
{
  assert.ok(outputNodeSrc.includes("state === 'generating' && hasContent"));
  assert.ok(outputNodeSrc.includes('<CanvasGeneratingWave\n          variant="revise"'));
  assert.ok(outputNodeSrc.includes('<CanvasGeneratingWave variant="create"'));
}

console.log('canvas-generating-wave.test.ts passed');
