#!/usr/bin/env node
/**
 * Prepare every runtime asset the browser pipeline needs, under `public/`.
 *
 *   pnpm --filter @facemark/admin fetch:model
 *
 * Nothing is loaded from a CDN at run time. That is not just an offline nicety — the
 * first version of this file pointed at pinned CDN URLs that had drifted from the
 * installed packages (ORT 1.20.1 assets against 1.27.0 JS glue), and the mismatch
 * showed up as the Capture button hanging forever with no error. Copying the WASM out
 * of `node_modules` makes the version correct by construction.
 *
 * ⚠️  LICENCE: InsightFace `buffalo_s` weights are **non-commercial research use only**.
 *     Fine for a demo. Not fine for a product. See docs/DEMO-SCOPE.md.
 */
import { createWriteStream } from 'node:fs';
import { cp, mkdir, readFile, rename, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const PUBLIC = join(ROOT, 'public');

const DOWNLOADS = [
  {
    name: 'face embedding model (InsightFace w600k_mbf)',
    url: 'https://huggingface.co/immich-app/buffalo_s/resolve/main/recognition/model.onnx',
    target: join(PUBLIC, 'models', 'w600k_mbf.onnx'),
    bytes: 13_616_099,
  },
  {
    name: 'MediaPipe face landmarker',
    url: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
    target: join(PUBLIC, 'models', 'face_landmarker.task'),
    bytes: 3_758_596,
  },
];

/** Copied rather than downloaded, so the assets always match the installed packages. */
const COPIES = [
  {
    name: 'ONNX Runtime WASM',
    from: join(ROOT, 'node_modules', 'onnxruntime-web', 'dist'),
    to: join(PUBLIC, 'ort'),
    filter: (f) => f.endsWith('.wasm') || f.endsWith('.mjs'),
  },
  {
    name: 'MediaPipe vision WASM',
    from: join(ROOT, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm'),
    to: join(PUBLIC, 'mediapipe', 'wasm'),
    filter: () => true,
  },
];

async function download({ name, url, target, bytes }, attempt = 1) {
  const MAX_ATTEMPTS = 15;

  try {
    if ((await stat(target)).size === bytes) {
      process.stdout.write(`  ✓ ${name} — already present\n`);
      return;
    }
  } catch {
    /* not present yet */
  }

  let have = 0;
  try {
    have = (await stat(`${target}.part`)).size;
  } catch {
    have = 0;
  }

  process.stdout.write(
    `  ↓ ${name} — ${(have / 1e6).toFixed(1)}/${(bytes / 1e6).toFixed(1)} MB (attempt ${attempt})\n`,
  );

  try {
    const response = await fetch(url, have > 0 ? { headers: { Range: `bytes=${have}-` } } : {});
    if (!response.ok && response.status !== 206) throw new Error(`HTTP ${response.status}`);
    if (!response.body) throw new Error('empty response body');

    await pipeline(
      Readable.fromWeb(response.body),
      createWriteStream(`${target}.part`, { flags: have > 0 ? 'a' : 'w' }),
    );
  } catch (error) {
    if (attempt >= MAX_ATTEMPTS) throw error;
    await new Promise((r) => setTimeout(r, 2000));
    return download({ name, url, target, bytes }, attempt + 1);
  }

  const size = (await stat(`${target}.part`)).size;
  if (size < bytes) {
    if (attempt >= MAX_ATTEMPTS) throw new Error(`incomplete: ${size} of ${bytes} bytes`);
    return download({ name, url, target, bytes }, attempt + 1);
  }

  await rename(`${target}.part`, target);
  process.stdout.write(`  ✓ ${name}\n`);
}

process.stdout.write('Vendoring runtime assets into public/\n\n');

for (const { name, from, to, filter } of COPIES) {
  await mkdir(to, { recursive: true });
  await cp(from, to, { recursive: true, filter: (src) => !src.includes('.') || filter(src) });
  process.stdout.write(`  ✓ ${name} — copied from node_modules\n`);
}

await mkdir(join(PUBLIC, 'models'), { recursive: true });
for (const item of DOWNLOADS) {
  await download(item).catch((error) => {
    process.stdout.write(`  ✗ ${item.name}: ${String(error)}\n     download by hand: ${item.url}\n`);
    process.exitCode = 1;
  });
}

// Record what was vendored, so a stale asset set is diagnosable rather than mysterious.
const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
process.stdout.write(
  `\nAssets vendored for onnxruntime-web ${pkg.dependencies['onnxruntime-web']} / ` +
    `@mediapipe/tasks-vision ${pkg.dependencies['@mediapipe/tasks-vision']}\n` +
    'InsightFace w600k_mbf — NON-COMMERCIAL USE ONLY\n',
);
