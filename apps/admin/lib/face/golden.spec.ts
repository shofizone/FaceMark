import { describe, expect, it } from 'vitest';

import golden from '@facemark/model-config/golden/synthetic-112.json';
import preprocessing from '@facemark/model-config/preprocessing.json';
import { fnv1a32, spotValues, syntheticFixture, FIXTURE_COEFFICIENTS } from './fixture';
import { preprocessToFloat32 } from './embed';

/**
 * Cross-stack parity, TypeScript side. The Dart twin is
 * `apps/mobile/test/golden_test.dart` and asserts the same numbers.
 *
 * Runs in plain Node — no browser, no model, no GPU — so it is cheap enough to gate
 * every commit. It catches the failure this project has already hit twice: a
 * preprocessing constant that is wrong in a way nothing throws on, and which presents
 * as "the model isn't accurate enough".
 */
describe('golden fixture', () => {
  it('generates the documented pattern', () => {
    const fixture = syntheticFixture(112);
    expect(fixture.width).toBe(112);
    expect(fixture.data.length).toBe(112 * 112 * 4);

    // Spot-check the formula against the value recorded in the golden file, so the
    // fixture definition and its documentation cannot drift apart.
    const { coefficients } = golden.fixture;
    expect(coefficients.r).toEqual(FIXTURE_COEFFICIENTS.r);
    expect(coefficients.g).toEqual(FIXTURE_COEFFICIENTS.g);
    expect(coefficients.b).toEqual(FIXTURE_COEFFICIENTS.b);

    // Pixel (3, 5): r = 3*7 + 5*3 = 36, g = 3*5 + 5*11 = 70, b = 3*13 + 5*2 = 49
    const i = (5 * 112 + 3) * 4;
    expect([fixture.data[i], fixture.data[i + 1], fixture.data[i + 2]]).toEqual([36, 70, 49]);
  });

  it('uses different coefficients per channel', () => {
    // Otherwise an RGB/BGR swap cancels out and the whole fixture proves nothing.
    const sets = [FIXTURE_COEFFICIENTS.r, FIXTURE_COEFFICIENTS.g, FIXTURE_COEFFICIENTS.b];
    const encoded = new Set(sets.map((c) => `${c.x},${c.y}`));
    expect(encoded.size).toBe(3);
  });
});

describe('preprocessing parity (ADR-0007)', () => {
  const tensor = preprocessToFloat32(syntheticFixture(112));

  it('produces a tensor of the declared length', () => {
    expect(tensor.length).toBe(golden.tensor.length);
    expect(tensor.length).toBe(3 * 112 * 112);
  });

  it('matches the golden hash', () => {
    // A failure here means the pipeline changed. Find out why before regenerating —
    // the whole point of a golden is that it does not move to accommodate a bug.
    expect(fnv1a32(tensor)).toBe(golden.tensor.fnv1a32);
  });

  it('matches the golden spot values', () => {
    // Reported alongside the hash so a failure says *where* the tensors diverge.
    expect(spotValues(tensor)).toEqual(golden.tensor.spot_values);
  });

  it('was generated for the current model version and layout', () => {
    expect(golden.model_version).toBe(preprocessing.model_version);
    expect(golden.tensor.layout).toBe(preprocessing.input.layout);
    expect(golden.tensor.channel_order).toBe(preprocessing.input.channel_order);
  });

  it('scales into [-1, 1]', () => {
    // (0 - 127.5) / 127.5 = -1 and (255 - 127.5) / 127.5 = 1, so anything outside means
    // the mean or std is wrong — the exact bug that shipped as std = 128.
    let min = Infinity;
    let max = -Infinity;
    for (const v of tensor) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
    expect(min).toBeGreaterThanOrEqual(-1);
    expect(max).toBeLessThanOrEqual(1);
    expect(min).toBeCloseTo(-1, 2);
    expect(max).toBeCloseTo(1, 2);
  });

  it('lays channels out planar, as NCHW requires', () => {
    // In NCHW the first 12,544 values are all red. If the layout silently flipped to
    // interleaved, consecutive values would cycle through channels instead.
    const pixels = 112 * 112;
    const fixture = syntheticFixture(112);
    const mean = preprocessing.normalisation.mean[0] as number;
    const std = preprocessing.normalisation.std[0] as number;

    for (const i of [0, 1, 500, pixels - 1]) {
      const expected = ((fixture.data[i * 4] as number) - mean) / std;
      expect(tensor[i]).toBeCloseTo(expected, 6);
    }
  });

  it('rejects a crop of the wrong size rather than silently resizing', () => {
    expect(() => preprocessToFloat32(syntheticFixture(96))).toThrow(/model expects/);
  });
});
