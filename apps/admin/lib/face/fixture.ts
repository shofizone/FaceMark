/**
 * The deterministic synthetic fixture used for cross-stack parity.
 *
 * Not a face — an arithmetic pattern. It pins the parts of the pipeline that actually
 * diverge between implementations (channel order, tensor layout, normalisation) without
 * putting biometric data in the repository (CLAUDE.md rule 1).
 *
 * Every stack generates this identically. The Dart twin lives in
 * `apps/mobile/lib/src/face/fixture.dart` and must stay byte-for-byte equivalent.
 */

/**
 * Per-channel coefficients.
 *
 * Deliberately different for each channel: against a grey or symmetric pattern an
 * RGB/BGR swap cancels out and the fixture proves nothing. With these, a channel swap
 * changes every value.
 */
export const FIXTURE_COEFFICIENTS = {
  r: { x: 7, y: 3 },
  g: { x: 5, y: 11 },
  b: { x: 13, y: 2 },
} as const;

/** Generate the RGBA fixture image at the given size. */
export function syntheticFixture(size: number): {
  width: number;
  height: number;
  data: Uint8ClampedArray;
} {
  const data = new Uint8ClampedArray(size * size * 4);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      data[i] = (x * FIXTURE_COEFFICIENTS.r.x + y * FIXTURE_COEFFICIENTS.r.y) % 256;
      data[i + 1] = (x * FIXTURE_COEFFICIENTS.g.x + y * FIXTURE_COEFFICIENTS.g.y) % 256;
      data[i + 2] = (x * FIXTURE_COEFFICIENTS.b.x + y * FIXTURE_COEFFICIENTS.b.y) % 256;
      data[i + 3] = 255;
    }
  }

  return { width: size, height: size, data };
}

/**
 * FNV-1a over the float32 bytes.
 *
 * A hash rather than 37,632 stored numbers: exact, tiny, and it fails loudly on any
 * divergence. FNV-1a rather than SHA-256 because it needs no crypto library on any of
 * the three stacks, and this is a change detector, not a security boundary.
 */
export function fnv1a32(values: Float32Array): string {
  const bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i] as number;
    // hash *= 16777619, in 32-bit arithmetic without overflowing the float53 mantissa.
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Spot values, so a failure says *where* the tensors diverge rather than just *that*. */
export function spotValues(values: Float32Array): { index: number; value: number }[] {
  const indices = [0, 1, 2, 1000, 12544, 12545, 25088, 25089, values.length - 1];
  return indices
    .filter((i) => i >= 0 && i < values.length)
    .map((index) => ({ index, value: Number((values[index] as number).toFixed(6)) }));
}
