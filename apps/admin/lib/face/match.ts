/**
 * Matching: cosine similarity, the dual-threshold decision, and group assignment.
 *
 * The mirror of `ml-eval`'s trials + assignment modules. Every rule here is an ADR:
 * max-over-templates and section scoping (ADR-0006), the uncertain band (ADR-0002),
 * and the unknown sink (ADR-0010).
 */

import { UNASSIGNED, solveAssignment } from './hungarian';

export interface GalleryTemplate {
  studentId: string;
  vector: Float32Array;
}

export interface GalleryStudent {
  studentId: string;
  name: string;
  /** Lookalike policy from enrollment — forced to review regardless of score. */
  alwaysConfirm?: boolean;
}

export interface Thresholds {
  /** At or above: auto-suggest as present. */
  tAccept: number;
  /** Below: not attributed to anyone. */
  tReject: number;
}

export type FaceState = 'matched' | 'uncertain' | 'unknown';

export interface FaceDecision {
  faceIndex: number;
  studentId: string | null;
  score: number;
  state: FaceState;
  /** Set when the state was forced to `uncertain` despite a confident score. */
  forcedReason?: 'always_confirm';
}

/** Cosine similarity of two L2-normalised vectors. */
export function cosine(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) {
    // ADR-0005: never compare across model versions. Differing lengths mean exactly
    // that, and silently returning a number here would be the worst possible outcome.
    throw new Error(`embedding dimension mismatch: ${a.length} vs ${b.length}`);
  }
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] as number) * (b[i] as number);
  return sum;
}

export function l2Normalise(v: Float32Array): Float32Array {
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += (v[i] as number) ** 2;
  const norm = Math.sqrt(sum);
  if (norm === 0) return v;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = (v[i] as number) / norm;
  return out;
}

/**
 * Score every probe face against every gallery student.
 *
 * A student's score is the **max** over their templates, not the mean — a student with
 * one excellent and one poor template should match on the excellent one, which is what
 * having several templates is for.
 */
export function scoreMatrix(
  faces: Float32Array[],
  students: GalleryStudent[],
  templates: GalleryTemplate[],
): number[][] {
  const byStudent = new Map<string, Float32Array[]>();
  for (const t of templates) {
    const list = byStudent.get(t.studentId);
    if (list) list.push(t.vector);
    else byStudent.set(t.studentId, [t.vector]);
  }

  return faces.map((face) =>
    students.map((student) => {
      const vectors = byStudent.get(student.studentId);
      if (!vectors || vectors.length === 0) return -1;
      let best = -1;
      for (const v of vectors) {
        const s = cosine(face, v);
        if (s > best) best = s;
      }
      return best;
    }),
  );
}

/** Individual-scan decision: best student wins, subject to the dual threshold. */
export function decideIndividual(
  scores: number[],
  students: GalleryStudent[],
  thresholds: Thresholds,
): FaceDecision {
  let bestIndex = -1;
  let bestScore = -1;
  scores.forEach((score, index) => {
    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  });

  const student = bestIndex >= 0 ? students[bestIndex] : undefined;
  return applyThresholds(0, student?.studentId ?? null, bestScore, student, thresholds);
}

/**
 * Group-mode decision: joint one-to-one assignment with an unknown sink.
 *
 * Two properties a per-face argmax cannot give us:
 *
 *  - **No student is claimed twice.** With lookalikes, two faces can both score highest
 *    on the same student; the joint solve gives them to whoever wants them more.
 *  - **Faces can be declined.** The sink column lets a visitor, the teacher, or a face
 *    through a doorway come out as "not recognised" instead of being force-matched to
 *    whichever student happens to be least dissimilar. That force-match is the single
 *    worst error this system can make.
 */
export function decideGroup(
  faces: Float32Array[],
  students: GalleryStudent[],
  templates: GalleryTemplate[],
  thresholds: Thresholds,
): FaceDecision[] {
  if (faces.length === 0) return [];

  const scores = scoreMatrix(faces, students, templates);
  const nStudents = students.length;
  const nFaces = faces.length;

  // Augment with one private sink column per face, so any number of faces can decline
  // independently. A single shared sink would let only one face be unknown.
  const FORBIDDEN = 1e6;
  const cost: number[][] = [];
  for (let i = 0; i < nFaces; i++) {
    const row = new Array<number>(nStudents + nFaces).fill(FORBIDDEN);
    for (let j = 0; j < nStudents; j++) row[j] = -(scores[i]?.[j] ?? -1);
    row[nStudents + i] = -thresholds.tReject; // ADR-0010: sink cost derives from T_reject
    cost.push(row);
  }

  const assignment = solveAssignment(cost, nFaces, nStudents + nFaces);

  return assignment.map((column, faceIndex) => {
    if (column === UNASSIGNED || column >= nStudents) {
      return { faceIndex, studentId: null, score: scores[faceIndex]?.[0] ?? -1, state: 'unknown' };
    }
    const student = students[column];
    const score = scores[faceIndex]?.[column] ?? -1;
    return applyThresholds(faceIndex, student?.studentId ?? null, score, student, thresholds);
  });
}

/**
 * The dual-threshold rule (ADR-0002), applied after assignment.
 *
 * Assignment optimality never overrides the threshold policy: a face the solver placed
 * confidently still goes to review if its score lands in the band. The solver's job is
 * *who*, not *how sure*.
 */
function applyThresholds(
  faceIndex: number,
  studentId: string | null,
  score: number,
  student: GalleryStudent | undefined,
  thresholds: Thresholds,
): FaceDecision {
  if (score < thresholds.tReject || studentId === null) {
    return { faceIndex, studentId: null, score, state: 'unknown' };
  }
  if (student?.alwaysConfirm) {
    // Enrollment found a lookalike for this student. Never auto-accept them, however
    // high the score — a confident wrong answer is precisely the risk being managed.
    return { faceIndex, studentId, score, state: 'uncertain', forcedReason: 'always_confirm' };
  }
  if (score >= thresholds.tAccept) {
    return { faceIndex, studentId, score, state: 'matched' };
  }
  return { faceIndex, studentId, score, state: 'uncertain' };
}
