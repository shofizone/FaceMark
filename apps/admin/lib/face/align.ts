/**
 * 5-point face alignment — the similarity warp to the ArcFace reference geometry.
 *
 * This is the step where the browser and server pipelines most often diverge, and a
 * divergence here degrades cosine similarity silently: matching just gets worse, with
 * no error anywhere. ADR-0007 exists because of that failure mode, and the golden crop
 * test is what catches it.
 *
 * Reference landmark coordinates come from `packages/model-config/preprocessing.json`
 * — never hardcode them here.
 */

export interface Point {
  x: number;
  y: number;
}

/**
 * Similarity transform: uniform scale + rotation + translation, no reflection, no shear.
 *
 * Represented by the four parameters of
 *   x' = a·x − b·y + tx
 *   y' = b·x + a·y + ty
 * which is the same model as skimage's `SimilarityTransform`, the one InsightFace's
 * reference alignment uses.
 */
export interface SimilarityTransform {
  a: number;
  b: number;
  tx: number;
  ty: number;
}

/**
 * Least-squares fit of the similarity transform mapping `src` onto `dst`.
 *
 * Solved as a linear system in (a, b, tx, ty) rather than via Umeyama/SVD. For a
 * similarity transform without reflection the two are equivalent, and the linear form
 * has no SVD to get subtly wrong — which matters, because a subtly wrong alignment is
 * indistinguishable from a weak model.
 */
export function estimateSimilarity(src: Point[], dst: Point[]): SimilarityTransform {
  if (src.length !== dst.length || src.length < 2) {
    throw new Error(`need >= 2 matched points, got ${src.length}/${dst.length}`);
  }

  // Normal equations for the 2n x 4 system.
  const ata = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];
  const atb = [0, 0, 0, 0];

  for (let i = 0; i < src.length; i++) {
    const s = src[i] as Point;
    const d = dst[i] as Point;
    // Row pair contributed by this correspondence.
    const rows = [
      { r: [s.x, -s.y, 1, 0], y: d.x },
      { r: [s.y, s.x, 0, 1], y: d.y },
    ];
    for (const { r, y } of rows) {
      for (let m = 0; m < 4; m++) {
        for (let n = 0; n < 4; n++) {
          (ata[m] as number[])[n] = ((ata[m] as number[])[n] as number) + (r[m] as number) * (r[n] as number);
        }
        atb[m] = (atb[m] as number) + (r[m] as number) * y;
      }
    }
  }

  const [a, b, tx, ty] = solve4x4(ata, atb);
  return { a, b, tx, ty };
}

/** Gaussian elimination with partial pivoting. Four unknowns; no library warranted. */
function solve4x4(matrix: number[][], rhs: number[]): [number, number, number, number] {
  const m = matrix.map((row, i) => [...(row as number[]), rhs[i] as number]);

  for (let col = 0; col < 4; col++) {
    let pivot = col;
    for (let row = col + 1; row < 4; row++) {
      if (Math.abs((m[row] as number[])[col] as number) > Math.abs((m[pivot] as number[])[col] as number)) {
        pivot = row;
      }
    }
    const tmp = m[col] as number[];
    m[col] = m[pivot] as number[];
    m[pivot] = tmp;

    const pivotValue = (m[col] as number[])[col] as number;
    if (Math.abs(pivotValue) < 1e-12) {
      // Degenerate landmarks — collinear or coincident. Refusing beats emitting a
      // transform that produces a garbage crop the rest of the pipeline trusts.
      throw new Error('degenerate landmark configuration; cannot estimate alignment');
    }

    for (let row = 0; row < 4; row++) {
      if (row === col) continue;
      const factor = ((m[row] as number[])[col] as number) / pivotValue;
      for (let k = col; k <= 4; k++) {
        (m[row] as number[])[k] = ((m[row] as number[])[k] as number) - factor * ((m[col] as number[])[k] as number);
      }
    }
  }

  return [0, 1, 2, 3].map((i) => ((m[i] as number[])[4] as number) / ((m[i] as number[])[i] as number)) as [
    number,
    number,
    number,
    number,
  ];
}

/** Apply the transform to a point. Used by the golden tests and for debug overlays. */
export function applyTransform(t: SimilarityTransform, p: Point): Point {
  return { x: t.a * p.x - t.b * p.y + t.tx, y: t.b * p.x + t.a * p.y + t.ty };
}

/** Uniform scale factor implied by the transform — the face's size ratio after warping. */
export function transformScale(t: SimilarityTransform): number {
  return Math.hypot(t.a, t.b);
}

/**
 * Warp a detected face into the model's input crop.
 *
 * `ctx.setTransform(a, b, c, d, e, f)` maps (x,y) → (a·x + c·y + e, b·x + d·y + f), so
 * the similarity parameters map onto it as (a, b, −b, a, tx, ty).
 */
export function warpToCrop(
  source: CanvasImageSource,
  transform: SimilarityTransform,
  size: number,
): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D canvas context unavailable');

  // Bilinear resampling, matching the interpolation declared in model-config. The
  // browser gives no direct filter control, so `imageSmoothingQuality` is the closest
  // lever — another reason the golden crop test compares pixels, not vibes.
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const { a, b, tx, ty } = transform;
  ctx.setTransform(a, b, -b, a, tx, ty);
  ctx.drawImage(source, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  return ctx.getImageData(0, 0, size, size);
}
