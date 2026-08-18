/**
 * Face detection and landmarks, via MediaPipe FaceLandmarker.
 *
 * Provides the four things the rest of the pipeline needs: the 5 ArcFace alignment
 * points, head pose for the quality gate, eye openness, and a bounding box.
 */

import {
  FaceLandmarker,
  FilesetResolver,
  type FaceLandmarkerResult,
} from '@mediapipe/tasks-vision';

import type { Point } from './align';

/**
 * Canonical face-mesh indices.
 *
 * Iris centres rather than eye corners: the iris is the closest thing the mesh has to
 * the pupil centre that ArcFace's reference geometry is defined against, and it is
 * stable under squinting in a way that corner midpoints are not.
 */
const MESH = {
  irisA: 468,
  irisB: 473,
  noseTip: 1,
  mouthCornerA: 61,
  mouthCornerB: 291,
} as const;

export interface DetectedFace {
  /** The 5 ArcFace points, ordered [eyeL, eyeR, nose, mouthL, mouthR] by image x. */
  landmarks: Point[];
  boundingBox: { x: number; y: number; width: number; height: number };
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  eyeOpenProbability: number;
}

let landmarker: FaceLandmarker | null = null;
let loading: Promise<FaceLandmarker> | null = null;

/** Both served from our own origin — see the note in embed.ts about CDN drift. */
const WASM_PATH = '/mediapipe/wasm';
const MODEL_PATH = '/models/face_landmarker.task';

export async function initLandmarker(maxFaces = 50): Promise<FaceLandmarker> {
  if (landmarker) return landmarker;
  if (loading) return loading;

  loading = (async () => {
    const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);

    const options = (delegate: 'GPU' | 'CPU') => ({
      baseOptions: { modelAssetPath: MODEL_PATH, delegate },
      runningMode: 'IMAGE' as const,
      numFaces: maxFaces,
      // Both feed the quality gate: the transformation matrix gives head pose, the
      // blendshapes give eye openness.
      outputFacialTransformationMatrixes: true,
      outputFaceBlendshapes: true,
    });

    try {
      landmarker = await FaceLandmarker.createFromOptions(fileset, options('GPU'));
    } catch {
      // WebGL is unavailable often enough — headless, remote desktop, some Linux GPU
      // drivers — that silently falling back beats failing the whole demo.
      landmarker = await FaceLandmarker.createFromOptions(fileset, options('CPU'));
    }
    return landmarker;
  })();

  try {
    return await loading;
  } catch (cause) {
    loading = null;
    throw new Error(
      `Could not load the face detector from ${WASM_PATH} / ${MODEL_PATH}. ` +
        'Run `pnpm --filter @facemark/admin fetch:model`.',
      { cause },
    );
  }
}

export async function detectFaces(
  image: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement,
): Promise<DetectedFace[]> {
  const instance = await initLandmarker();
  const result = instance.detect(image);
  const width = 'videoWidth' in image ? image.videoWidth : image.width;
  const height = 'videoHeight' in image ? image.videoHeight : image.height;
  return parseResult(result, width, height);
}

export function parseResult(
  result: FaceLandmarkerResult,
  imageWidth: number,
  imageHeight: number,
): DetectedFace[] {
  return result.faceLandmarks.map((mesh, index) => {
    const at = (i: number): Point => {
      const p = mesh[i];
      if (!p) throw new Error(`face mesh missing landmark ${i}`);
      return { x: p.x * imageWidth, y: p.y * imageHeight };
    };

    // Order the paired points by image x rather than trusting a naming convention.
    // MediaPipe names landmarks from the subject's perspective and ArcFace's reference
    // geometry is defined in image coordinates, so hardcoding either mapping is a
    // coin flip that silently mirrors every crop if it lands wrong.
    const [eyeL, eyeR] = orderByX(at(MESH.irisA), at(MESH.irisB));
    const [mouthL, mouthR] = orderByX(at(MESH.mouthCornerA), at(MESH.mouthCornerB));
    const nose = at(MESH.noseTip);

    const pose = eulerFromMatrix(result.facialTransformationMatrixes?.[index]?.data);
    const blendshapes = result.faceBlendshapes?.[index]?.categories ?? [];

    return {
      landmarks: [eyeL, eyeR, nose, mouthL, mouthR],
      boundingBox: boundsOf(mesh, imageWidth, imageHeight),
      ...pose,
      eyeOpenProbability: eyeOpenness(blendshapes),
    };
  });
}

function orderByX(a: Point, b: Point): [Point, Point] {
  return a.x <= b.x ? [a, b] : [b, a];
}

function boundsOf(
  mesh: { x: number; y: number }[],
  imageWidth: number,
  imageHeight: number,
): DetectedFace['boundingBox'] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const p of mesh) {
    minX = Math.min(minX, p.x * imageWidth);
    minY = Math.min(minY, p.y * imageHeight);
    maxX = Math.max(maxX, p.x * imageWidth);
    maxY = Math.max(maxY, p.y * imageHeight);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * Head pose from MediaPipe's 4×4 facial transformation matrix (column-major).
 *
 * Standard ZYX Euler extraction, with the gimbal-lock branch handled explicitly —
 * a face at 90° yaw is nonsense for our purposes, but silently returning NaN would
 * poison the quality gate rather than failing it.
 */
export function eulerFromMatrix(
  m: Float32Array | number[] | undefined,
): { yawDeg: number; pitchDeg: number; rollDeg: number } {
  if (!m || m.length < 16) return { yawDeg: 0, pitchDeg: 0, rollDeg: 0 };

  const r00 = m[0] as number;
  const r10 = m[1] as number;
  const r20 = m[2] as number;
  const r21 = m[6] as number;
  const r22 = m[10] as number;

  const sy = Math.hypot(r00, r10);
  const degrees = 180 / Math.PI;

  if (sy < 1e-6) {
    return {
      pitchDeg: Math.atan2(-r20, sy) * degrees,
      yawDeg: 0,
      rollDeg: Math.atan2(-r21, r22) * degrees,
    };
  }

  return {
    pitchDeg: Math.atan2(-r20, sy) * degrees,
    yawDeg: Math.atan2(r10, r00) * degrees,
    rollDeg: Math.atan2(r21, r22) * degrees,
  };
}

/** Eye openness from blink blendshapes — the more-closed eye decides. */
export function eyeOpenness(categories: { categoryName?: string; score: number }[]): number {
  const blink = categories
    .filter((c) => c.categoryName === 'eyeBlinkLeft' || c.categoryName === 'eyeBlinkRight')
    .map((c) => c.score);
  if (blink.length === 0) return 1;
  return 1 - Math.max(...blink);
}
