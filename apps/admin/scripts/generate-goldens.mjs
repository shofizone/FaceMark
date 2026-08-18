#!/usr/bin/env node
/**
 * Regenerate the cross-stack golden fixtures.
 *
 *   node scripts/generate-goldens.mjs          # needs `next dev` on :3000
 *
 * Run this ONLY when the model version changes, as a deliberate act reviewed alongside
 * the eval report that justified the new model. A golden regenerated because a test
 * failed is not a golden — it is a rubber stamp.
 *
 * The tensor golden is computed in plain Node. The embedding golden needs the model, so
 * it is computed in a real browser through the same code path the app uses.
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright';

const HERE = dirname(fileURLToPath(import.meta.url));
const GOLDEN_DIR = join(HERE, '..', '..', '..', 'packages', 'model-config', 'golden');
const CONFIG = JSON.parse(
  readFileSync(join(HERE, '..', '..', '..', 'packages', 'model-config', 'preprocessing.json'), 'utf8'),
);
const BASE = process.env.DEMO_URL ?? 'http://localhost:3000';

const SIZE = CONFIG.input.width;
const COEFF = { r: [7, 3], g: [5, 11], b: [13, 2] };

// --- the fixture and the tensor, in plain Node --------------------------------
function syntheticFixture(size) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      data[i] = (x * COEFF.r[0] + y * COEFF.r[1]) % 256;
      data[i + 1] = (x * COEFF.g[0] + y * COEFF.g[1]) % 256;
      data[i + 2] = (x * COEFF.b[0] + y * COEFF.b[1]) % 256;
      data[i + 3] = 255;
    }
  }
  return { width: size, height: size, data };
}

function preprocess(crop) {
  const { mean, std } = CONFIG.normalisation;
  const order = CONFIG.input.channel_order === 'BGR' ? [2, 1, 0] : [0, 1, 2];
  const planar = CONFIG.input.layout === 'NCHW';
  const pixels = crop.width * crop.height;
  const out = new Float32Array(3 * pixels);

  for (let i = 0; i < pixels; i++) {
    for (let c = 0; c < 3; c++) {
      const value = (crop.data[i * 4 + order[c]] - mean[c]) / std[c];
      if (planar) out[c * pixels + i] = value;
      else out[i * 3 + c] = value;
    }
  }
  return out;
}

function fnv1a32(values) {
  const bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

const fixture = syntheticFixture(SIZE);
const tensor = preprocess(fixture);
const spots = [0, 1, 2, 1000, 12544, 12545, 25088, 25089, tensor.length - 1]
  .filter((i) => i >= 0 && i < tensor.length)
  .map((index) => ({ index, value: Number(tensor[index].toFixed(6)) }));

mkdirSync(GOLDEN_DIR, { recursive: true });

writeFileSync(
  join(GOLDEN_DIR, 'synthetic-112.json'),
  `${JSON.stringify(
    {
      _comment: [
        'Cross-stack parity golden. Regenerate only on a model-version change.',
        'Not a face — an arithmetic pattern, so no biometric data enters the repo.',
        'See golden/README.md.',
      ],
      model_version: CONFIG.model_version,
      config_version: CONFIG.config_version,
      fixture: {
        size: SIZE,
        formula: 'channel = (x * cx + y * cy) mod 256',
        coefficients: { r: { x: 7, y: 3 }, g: { x: 5, y: 11 }, b: { x: 13, y: 2 } },
      },
      tensor: {
        length: tensor.length,
        layout: CONFIG.input.layout,
        channel_order: CONFIG.input.channel_order,
        fnv1a32: fnv1a32(tensor),
        spot_values: spots,
      },
    },
    null,
    2,
  )}\n`,
);
console.log(`  ✓ synthetic-112.json — tensor fnv1a32 ${fnv1a32(tensor)}`);

// --- the embedding, in a real browser ------------------------------------------
const browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
const page = await browser.newPage();
await page.goto(`${BASE}/selftest`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(
  () => ['done', 'failed'].includes(document.querySelector('[data-testid="phase"]')?.textContent ?? ''),
  { timeout: 180_000 },
);

const embedding = await page.evaluate(async ({ size, coeff }) => {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      image.data[i] = (x * coeff.r[0] + y * coeff.r[1]) % 256;
      image.data[i + 1] = (x * coeff.g[0] + y * coeff.g[1]) % 256;
      image.data[i + 2] = (x * coeff.b[0] + y * coeff.b[1]) % 256;
      image.data[i + 3] = 255;
    }
  }
  // `window.__facemarkEmbed` is exposed by the self-test page precisely so this script
  // exercises the app's own code path rather than a reimplementation of it.
  return Array.from(await window.__facemarkEmbed(image));
}, { size: SIZE, coeff: COEFF });

await browser.close();

writeFileSync(
  join(GOLDEN_DIR, 'synthetic-112-embedding.json'),
  `${JSON.stringify(
    {
      _comment: [
        'Expected 512-d output for the synthetic-112 fixture.',
        'Pins the model file itself, not just preprocessing.',
      ],
      model_version: CONFIG.model_version,
      dim: embedding.length,
      l2_normalised: true,
      embedding: embedding.map((v) => Number(v.toFixed(6))),
    },
    null,
    2,
  )}\n`,
);
console.log(`  ✓ synthetic-112-embedding.json — ${embedding.length}-d`);
