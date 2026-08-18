#!/usr/bin/env node
/**
 * Drive the real browser pipeline in headless Chromium.
 *
 * Exists because the pipeline was once reported as "verified" on the strength of a
 * passing typecheck and green unit tests, while the actual detect → align → embed path
 * had never run in a browser. It didn't work. This is the check that would have caught
 * it: real Chromium, real WASM, real weights, a real getUserMedia stream.
 *
 *   node scripts/verify-pipeline.mjs             # needs `next dev` on :3000
 *   node scripts/verify-pipeline.mjs --headed    # watch it happen
 *   node scripts/verify-pipeline.mjs --face path/to/face.jpg   # feed a real face
 */
import { chromium } from 'playwright';

const BASE = process.env.DEMO_URL ?? 'http://localhost:3000';
const HEADED = process.argv.includes('--headed');
const faceArg = process.argv.indexOf('--face');
const FACE_FILE = faceArg > -1 ? process.argv[faceArg + 1] : null;

const args = [
  // Chromium's synthetic camera: resolves getUserMedia with no device and no prompt.
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
  '--autoplay-policy=no-user-gesture-required',
];
// A real face, played as if it were the webcam. Chromium wants Y4M/MJPEG, so this is
// only wired up when the caller supplies one.
if (FACE_FILE) args.push(`--use-file-for-fake-video-capture=${FACE_FILE}`);

// Prefer the system Chrome. Playwright's bundled Chromium is a large download that
// often lags the installed playwright version, and this check should not require one.
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: !HEADED, args });
} catch {
  browser = await chromium.launch({ headless: !HEADED, args });
}
const context = await browser.newContext({ permissions: ['camera'] });
const page = await context.newPage();

const problems = [];
page.on('console', (m) => {
  if (m.type() === 'error') problems.push(m.text());
});
page.on('pageerror', (e) => problems.push(e.message));
page.on('response', (r) => {
  if (r.status() >= 400) problems.push(`HTTP ${r.status()} ${r.url()}`);
});

process.stdout.write(`\nVerifying the browser pipeline at ${BASE}/selftest\n\n`);

await page.goto(`${BASE}/selftest`, { waitUntil: 'domcontentloaded' });

// Warm-up pulls ~20 MB of WASM and weights on a cold Next dev build.
await page.waitForFunction(
  () => ['done', 'failed'].includes(document.querySelector('[data-testid="phase"]')?.textContent ?? ''),
  { timeout: 180_000 },
);

// Feed real faces through the pipeline. The camera path proves the plumbing; only a
// real face proves the embeddings mean anything.
const FACES = process.env.FACE_DIR;
if (FACES) {
  const { readdirSync } = await import('node:fs');
  const { join } = await import('node:path');
  const files = readdirSync(FACES).filter((f) => /\.(jpe?g|png)$/i.test(f)).map((f) => join(FACES, f));
  if (files.length > 0) {
    process.stdout.write(`\n  Feeding ${files.length} face images…\n\n`);
    await page.setInputFiles('[data-testid="file-input"]', files);
    await page.waitForFunction(
      () => ['done', 'failed'].includes(document.querySelector('[data-testid="phase"]')?.textContent ?? ''),
      { timeout: 180_000 },
    );
  }
}

const checks = await page.$$eval('[data-testid="checks"] li', (items) =>
  items.map((li) => ({
    ok: li.getAttribute('data-ok'),
    label: li.children[1]?.textContent ?? '',
    detail: li.children[2]?.textContent ?? '',
  })),
);

// When the caller says what the uploads are, assert the separation rather than just
// printing it. Genuine pairs must clear T_accept; impostor pairs must fall below
// T_reject. Anything landing between the two is the uncertain band working, but on a
// deliberate test set it means the model is weaker than the thresholds assume.
const EXPECT = process.env.EXPECT;
let failed = 0;
for (const c of checks) {
  const mark = c.ok === 'null' ? 'ℹ' : c.ok === 'true' ? '✓' : '✗';
  if (c.ok === 'false') failed++;
  process.stdout.write(`  ${mark} ${c.label.padEnd(30)} ${c.detail}\n`);
}

if (EXPECT) {
  const pairs = checks
    .filter((c) => c.label.includes(' vs '))
    .map((c) => Number(/cosine (-?[\d.]+)/.exec(c.detail)?.[1] ?? NaN))
    .filter((n) => !Number.isNaN(n));

  const T_ACCEPT = 0.45;
  const T_REJECT = 0.25;

  if (pairs.length > 0) {
    const lo = Math.min(...pairs);
    const hi = Math.max(...pairs);

    if (EXPECT === 'same') {
      // Genuine pairs must clear T_accept, or real matches would need a teacher tap.
      const ok = lo >= T_ACCEPT;
      if (!ok) failed++;
      process.stdout.write(
        `\n  ${ok ? '✓' : '✗'} genuine pairs clear T_accept — cosine ${lo.toFixed(4)}..${hi.toFixed(4)} (need >= ${T_ACCEPT})\n`,
      );
    } else {
      // The safety-critical bound is T_accept, not T_reject. An impostor above
      // T_reject is merely shown to the teacher as a candidate — conservative, not
      // wrong. An impostor above T_ACCEPT would be silently marked present, which is
      // the error this whole design exists to prevent.
      const ok = hi < T_ACCEPT;
      if (!ok) failed++;
      const banded = pairs.filter((p) => p >= T_REJECT).length;
      process.stdout.write(
        `\n  ${ok ? '✓' : '✗'} no impostor pair reaches T_accept — cosine ${lo.toFixed(4)}..${hi.toFixed(4)} (need < ${T_ACCEPT})\n`,
      );
      process.stdout.write(
        `  ℹ ${banded}/${pairs.length} impostor pairs land in the uncertain band (>= ${T_REJECT})` +
          `${banded > 0 ? ' — these become teacher taps, not errors' : ''}\n`,
      );
    }
  }
}

const phase = await page.textContent('[data-testid="phase"]');
process.stdout.write(`\n  phase: ${phase}\n`);

if (problems.length > 0) {
  process.stdout.write('\n  Console errors:\n');
  problems.forEach((p) => process.stdout.write(`    ${p}\n`));
}

if (!FACE_FILE) {
  process.stdout.write(
    '\n  Note: the synthetic camera shows a colour pattern, not a face, so zero\n' +
      '  detections is expected. Pass --face <file.y4m|.mjpeg> to feed a real one.\n',
  );
}

await browser.close();
process.stdout.write('\n');
process.exit(failed > 0 || phase === 'failed' ? 1 : 0);
