/**
 * The capture pipeline, end to end.
 *
 *   frame → detect → quality gate → align → 112×112 crop → embed → 512-d
 *
 * The same sequence the phone runs, running in a browser.
 * Each stage is separately testable and each rejection carries a reason, because "it
 * didn't work" is not something an operator can act on.
 */

import preprocessing from '@facemark/model-config/preprocessing.json';

import { estimateSimilarity, warpToCrop, type Point } from './align';
import { embed, initEmbedder } from './embed';
import { detectFaces, initLandmarker, type DetectedFace } from './landmarks';
import {
  assessQuality,
  laplacianVariance,
  meanBrightness,
  type QualityResult,
} from './quality';

export interface CapturedFace {
  face: DetectedFace;
  crop: ImageData;
  quality: QualityResult;
  /** Present only when the face passed the quality gate — we do not embed rejects. */
  embedding: Float32Array | null;
  /** Data URL of the aligned crop, for showing the operator what was captured. */
  preview: string;
}

const REFERENCE: Point[] = preprocessing.alignment.reference_landmarks.map(([x, y]) => ({
  x: x as number,
  y: y as number,
}));

const CROP_SIZE = preprocessing.input.width;

const THRESHOLDS = {
  minFaceHeightPx: preprocessing.quality_gates.min_face_height_px,
  maxYawDeg: preprocessing.quality_gates.max_yaw_deg,
  maxPitchDeg: preprocessing.quality_gates.max_pitch_deg,
  maxRollDeg: preprocessing.quality_gates.max_roll_deg,
  minEyeOpenProbability: preprocessing.quality_gates.min_eye_open_probability,
  minBrightness: preprocessing.quality_gates.min_brightness,
  maxBrightness: preprocessing.quality_gates.max_brightness,
  minLaplacianVariance: preprocessing.quality_gates.min_laplacian_variance,
};

/**
 * Load the detector and the embedding model before the operator touches anything.
 *
 * Roughly 20 MB of WASM and weights. Deferring it to the first capture meant the
 * button sat on "Working…" for the whole load with no indication of progress — which
 * is indistinguishable from a hang, and was in fact masking one.
 */
export async function warmUp(onStage?: (stage: string) => void): Promise<void> {
  onStage?.('Loading face detector…');
  await initLandmarker();
  onStage?.('Loading embedding model…');
  await initEmbedder();
  onStage?.('Ready');
}

/**
 * Process one frame.
 *
 * `enforceQuality` is on for enrollment and off for attendance. Enrollment templates
 * define the gallery forever, so a bad one poisons every future match and is worth
 * rejecting. An attendance capture is a one-off, and refusing to even try on a
 * back-row face would just push work onto the teacher — a low-confidence result is
 * more useful there than no result, and the uncertain band already handles it.
 */
export async function processFrame(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  options: { enforceQuality?: boolean } = {},
): Promise<CapturedFace[]> {
  const enforceQuality = options.enforceQuality ?? true;
  const faces = await detectFaces(source);
  const results: CapturedFace[] = [];

  for (const face of faces) {
    let crop: ImageData;
    try {
      const transform = estimateSimilarity(face.landmarks, REFERENCE);
      crop = warpToCrop(source, transform, CROP_SIZE);
    } catch {
      // Degenerate landmarks — skip rather than embed a garbage crop.
      continue;
    }

    const quality = assessQuality(
      {
        faceHeightPx: face.boundingBox.height,
        yawDeg: face.yawDeg,
        pitchDeg: face.pitchDeg,
        rollDeg: face.rollDeg,
        eyeOpenProbability: face.eyeOpenProbability,
        // Measured on the aligned crop, never the source frame — see quality.ts.
        brightness: meanBrightness(crop),
        laplacianVariance: laplacianVariance(crop),
      },
      THRESHOLDS,
    );

    const shouldEmbed = quality.passed || !enforceQuality;
    results.push({
      face,
      crop,
      quality,
      embedding: shouldEmbed ? await embed(crop) : null,
      preview: cropToDataUrl(crop),
    });
  }

  return results;
}

export function cropToDataUrl(crop: ImageData): string {
  const canvas = document.createElement('canvas');
  canvas.width = crop.width;
  canvas.height = crop.height;
  canvas.getContext('2d')?.putImageData(crop, 0, 0);
  return canvas.toDataURL('image/jpeg', 0.85);
}

/** Grab the current video frame into a canvas, so detection and warping see one image. */
export function snapshot(video: HTMLVideoElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d')?.drawImage(video, 0, 0);
  return canvas;
}
