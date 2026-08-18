import { describe, expect, it } from 'vitest';

import { applyTransform, estimateSimilarity, transformScale } from './align';
import { UNASSIGNED, solveAssignment } from './hungarian';
import { cosine, decideGroup, l2Normalise, scoreMatrix, type GalleryStudent } from './match';

const THRESHOLDS = { tAccept: 0.6, tReject: 0.3 };

function unit(values: number[]): Float32Array {
  return l2Normalise(Float32Array.from(values));
}

const students: GalleryStudent[] = [
  { studentId: 'A', name: 'Amina' },
  { studentId: 'B', name: 'Bilal' },
  { studentId: 'C', name: 'Chandni' },
];

// Four dimensions, three used by the gallery. The spare axis is orthogonal to every
// template, which lets a probe be constructed at an *exact* similarity to one student
// while scoring zero against the others — otherwise "make it 0.45 similar to A"
// unavoidably drags it towards B as well, and the test measures the wrong thing.
const templates = [
  { studentId: 'A', vector: unit([1, 0, 0, 0]) },
  { studentId: 'B', vector: unit([0, 1, 0, 0]) },
  { studentId: 'C', vector: unit([0, 0, 1, 0]) },
];

/** A probe with cosine exactly `similarity` to student A, and 0 to everyone else. */
function faceLike(similarity: number): Float32Array {
  return unit([similarity, 0, 0, Math.sqrt(1 - similarity ** 2)]);
}

describe('cosine', () => {
  it('is 1 for identical unit vectors', () => {
    expect(cosine(unit([1, 2, 3]), unit([1, 2, 3]))).toBeCloseTo(1, 6);
  });

  it('is 0 for orthogonal vectors', () => {
    expect(cosine(unit([1, 0, 0]), unit([0, 1, 0]))).toBeCloseTo(0, 6);
  });

  it('refuses to compare different dimensions', () => {
    // ADR-0005: never match across model versions. Differing length *is* that case,
    // and returning a plausible number here would be the worst possible outcome.
    expect(() => cosine(new Float32Array(512), new Float32Array(128))).toThrow(/dimension mismatch/);
  });
});

describe('scoreMatrix', () => {
  it('takes the max over a student’s templates, not the mean', () => {
    const withTwo = [
      { studentId: 'A', vector: unit([1, 0, 0, 0]) }, // perfect
      { studentId: 'A', vector: unit([0, 1, 0, 0]) }, // orthogonal
    ];
    const scores = scoreMatrix([unit([1, 0, 0, 0])], [students[0] as GalleryStudent], withTwo);
    expect(scores[0]?.[0]).toBeCloseTo(1, 6); // mean would be 0.5
  });

  it('returns -1 for a student with no templates', () => {
    const scores = scoreMatrix([faceLike(0.9)], students, []);
    expect(scores[0]).toEqual([-1, -1, -1]);
  });
});

describe('decideGroup — dual threshold (ADR-0002)', () => {
  it('marks a confident match', () => {
    const [decision] = decideGroup([faceLike(0.85)], students, templates, THRESHOLDS);
    expect(decision?.state).toBe('matched');
    expect(decision?.studentId).toBe('A');
  });

  it('routes a mid-band score to teacher review', () => {
    // 0.45: above T_reject (0.3), below T_accept (0.6). This is the band that becomes
    // an amber row the teacher has to look at.
    const [decision] = decideGroup([faceLike(0.45)], students, templates, THRESHOLDS);
    expect(decision?.state).toBe('uncertain');
    expect(decision?.studentId).toBe('A');
  });

  it('marks a below-T_reject face unknown and attributes it to nobody', () => {
    const [decision] = decideGroup([faceLike(0.1)], students, templates, THRESHOLDS);
    expect(decision?.state).toBe('unknown');
    expect(decision?.studentId).toBeNull();
  });

  it('forces a lookalike-flagged student to review despite a perfect score', () => {
    const flagged: GalleryStudent[] = [{ studentId: 'A', name: 'Amina', alwaysConfirm: true }];
    const [decision] = decideGroup([faceLike(0.99)], flagged, [templates[0]!], THRESHOLDS);
    expect(decision?.state).toBe('uncertain');
    expect(decision?.forcedReason).toBe('always_confirm');
  });
});

describe('decideGroup — unknown sink (ADR-0010)', () => {
  it('declines a stranger instead of force-matching them', () => {
    // The demo moment: someone walks into frame who is on nobody's roster.
    const stranger = faceLike(0.1);
    const decisions = decideGroup([faceLike(0.9), stranger], students, templates, THRESHOLDS);

    expect(decisions[0]?.studentId).toBe('A');
    expect(decisions[1]?.state).toBe('unknown');
    expect(decisions[1]?.studentId).toBeNull();
  });

  it('lets every face decline independently', () => {
    // A single shared sink column would let only one face be unknown.
    const strangers = [faceLike(0.05), faceLike(0.1), faceLike(0.15)];
    const decisions = decideGroup(strangers, students, templates, THRESHOLDS);
    expect(decisions.every((d) => d.state === 'unknown')).toBe(true);
  });

  it('never assigns one student to two faces', () => {
    // Both faces score highest on A, and both clear T_reject against B too. A per-face
    // argmax would hand A to both; the joint solve gives A to whoever wants it more and
    // routes the other to its second choice.
    const nearA1 = unit([0.9, 0.5, 0, 0]);
    const nearA2 = unit([0.85, 0.55, 0, 0]);
    const decisions = decideGroup([nearA1, nearA2], students, templates, THRESHOLDS);

    const claimed = decisions.map((d) => d.studentId).filter((s): s is string => s !== null);
    expect(new Set(claimed).size).toBe(claimed.length);
  });

  it('does not perturb other assignments when a stranger joins the frame', () => {
    const faces = [unit([1, 0, 0, 0]), unit([0, 1, 0, 0])];
    const before = decideGroup(faces, students, templates, THRESHOLDS);
    const after = decideGroup([...faces, faceLike(0.1)], students, templates, THRESHOLDS);

    expect(after.slice(0, 2).map((d) => d.studentId)).toEqual(before.map((d) => d.studentId));
    expect(after[2]?.state).toBe('unknown');
  });

  it('leaves absent students unassigned at no penalty', () => {
    // A student in no shot is simply not matched, and becomes absent at session close
    // (ADR-0009) — not force-matched to whoever is present.
    const decisions = decideGroup([faceLike(0.9)], students, templates, THRESHOLDS);
    expect(decisions).toHaveLength(1);
    expect(decisions[0]?.studentId).toBe('A');
  });

  it('returns nothing for no faces', () => {
    expect(decideGroup([], students, templates, THRESHOLDS)).toEqual([]);
  });
});

describe('solveAssignment', () => {
  it('picks the minimum-cost assignment', () => {
    const cost = [
      [1, 5],
      [5, 1],
    ];
    expect(solveAssignment(cost, 2, 2)).toEqual([0, 1]);
  });

  it('prefers the globally optimal pairing over the greedy one', () => {
    // Greedy takes row0→col0 (cost 1), forcing row1→col1 (cost 100), total 101.
    // Optimal is row0→col1, row1→col0, total 4.
    const cost = [
      [1, 2],
      [2, 100],
    ];
    expect(solveAssignment(cost, 2, 2)).toEqual([1, 0]);
  });

  it('handles more columns than rows', () => {
    const result = solveAssignment([[5, 1, 9]], 1, 3);
    expect(result).toEqual([1]);
  });

  it('rejects fewer columns than rows', () => {
    expect(() => solveAssignment([[1], [2]], 2, 1)).toThrow(/cols >= rows/);
  });

  it('returns nothing for no rows', () => {
    expect(solveAssignment([], 0, 3)).toEqual([]);
    expect(UNASSIGNED).toBe(-1);
  });
});

describe('estimateSimilarity (ADR-0007 alignment)', () => {
  const src = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
    { x: 0, y: 10 },
  ];

  it('recovers an exact translation', () => {
    const dst = src.map((p) => ({ x: p.x + 5, y: p.y - 3 }));
    const t = estimateSimilarity(src, dst);

    expect(t.a).toBeCloseTo(1, 6);
    expect(t.b).toBeCloseTo(0, 6);
    expect(t.tx).toBeCloseTo(5, 6);
    expect(t.ty).toBeCloseTo(-3, 6);
  });

  it('recovers an exact uniform scale', () => {
    const dst = src.map((p) => ({ x: p.x * 2.5, y: p.y * 2.5 }));
    expect(transformScale(estimateSimilarity(src, dst))).toBeCloseTo(2.5, 6);
  });

  it('recovers a 90° rotation', () => {
    const dst = src.map((p) => ({ x: -p.y, y: p.x }));
    const t = estimateSimilarity(src, dst);

    expect(t.a).toBeCloseTo(0, 6);
    expect(t.b).toBeCloseTo(1, 6);
    for (let i = 0; i < src.length; i++) {
      const mapped = applyTransform(t, src[i]!);
      expect(mapped.x).toBeCloseTo(dst[i]!.x, 5);
      expect(mapped.y).toBeCloseTo(dst[i]!.y, 5);
    }
  });

  it('introduces no shear when the data contains some', () => {
    // A similarity transform has 4 degrees of freedom, so it cannot represent shear.
    // It must fit the closest shear-free transform rather than silently distorting the
    // crop — a sheared face would embed to a different point in the space.
    const sheared = src.map((p) => ({ x: p.x + 0.4 * p.y, y: p.y }));
    const t = estimateSimilarity(src, sheared);

    const e1 = applyTransform(t, { x: 1, y: 0 });
    const e0 = applyTransform(t, { x: 0, y: 0 });
    const e2 = applyTransform(t, { x: 0, y: 1 });
    const axis1 = { x: e1.x - e0.x, y: e1.y - e0.y };
    const axis2 = { x: e2.x - e0.x, y: e2.y - e0.y };

    expect(axis1.x * axis2.x + axis1.y * axis2.y).toBeCloseTo(0, 6); // still orthogonal
    expect(Math.hypot(axis1.x, axis1.y)).toBeCloseTo(Math.hypot(axis2.x, axis2.y), 6); // still uniform
  });

  it('accepts collinear landmarks, which a similarity transform can still fit', () => {
    // Worth pinning down: collinear points defeat an *affine* fit but not a similarity
    // one, which needs only two distinct points to pin down scale and rotation.
    const collinear = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
    ];
    const t = estimateSimilarity(collinear, collinear.map((p) => ({ x: p.x * 2, y: p.y * 2 })));
    expect(transformScale(t)).toBeCloseTo(2, 6);
  });

  it('refuses coincident landmarks rather than emitting a garbage crop', () => {
    // Detection collapsing onto a single point leaves scale and rotation undetermined.
    // Throwing beats returning an arbitrary transform the rest of the pipeline trusts.
    const coincident = [
      { x: 1, y: 1 },
      { x: 1, y: 1 },
      { x: 1, y: 1 },
    ];
    expect(() => estimateSimilarity(coincident, coincident)).toThrow(/degenerate/);
  });
});
