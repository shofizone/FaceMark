/**
 * Capture quality gates.
 *
 * Run at capture time so the operator can fix the problem while the subject is still
 * standing there. A gate that only reports after upload produces a queue of unusable
 * photos and a person who has already left.
 *
 * Every rejection carries a specific, actionable reason. "Photo rejected" teaches an
 * operator nothing; "face too small — move closer" teaches them the rule in one go.
 */

export interface QualityThresholds {
  minFaceHeightPx: number;
  maxYawDeg: number;
  maxPitchDeg: number;
  maxRollDeg: number;
  minEyeOpenProbability: number;
  minBrightness: number;
  maxBrightness: number;
  minLaplacianVariance: number;
}

export interface QualityInput {
  faceHeightPx: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  eyeOpenProbability: number;
  /** Computed on the aligned crop, not the source frame — see `laplacianVariance`. */
  brightness: number;
  laplacianVariance: number;
}

export interface QualityIssue {
  code:
    | 'face_too_small'
    | 'yaw_too_large'
    | 'pitch_too_large'
    | 'roll_too_large'
    | 'eyes_closed'
    | 'too_dark'
    | 'too_bright'
    | 'too_blurry';
  message: string;
}

export interface QualityResult {
  passed: boolean;
  issues: QualityIssue[];
}

export function assessQuality(input: QualityInput, t: QualityThresholds): QualityResult {
  const issues: QualityIssue[] = [];

  if (input.faceHeightPx < t.minFaceHeightPx) {
    issues.push({
      code: 'face_too_small',
      message: `Face is ${Math.round(input.faceHeightPx)}px tall, needs ${t.minFaceHeightPx}px — move closer.`,
    });
  }
  if (Math.abs(input.yawDeg) > t.maxYawDeg) {
    issues.push({ code: 'yaw_too_large', message: 'Turn to face the camera directly.' });
  }
  if (Math.abs(input.pitchDeg) > t.maxPitchDeg) {
    issues.push({ code: 'pitch_too_large', message: 'Level your chin — looking too far up or down.' });
  }
  if (Math.abs(input.rollDeg) > t.maxRollDeg) {
    issues.push({ code: 'roll_too_large', message: 'Straighten your head — it is tilted.' });
  }
  if (input.eyeOpenProbability < t.minEyeOpenProbability) {
    issues.push({ code: 'eyes_closed', message: 'Eyes appear closed — hold still and try again.' });
  }
  if (input.brightness < t.minBrightness) {
    issues.push({ code: 'too_dark', message: 'Too dark — find better lighting.' });
  }
  if (input.brightness > t.maxBrightness) {
    issues.push({
      code: 'too_bright',
      message: 'Overexposed — move away from the window or bright light behind you.',
    });
  }
  if (input.laplacianVariance < t.minLaplacianVariance) {
    issues.push({ code: 'too_blurry', message: 'Blurry — hold the camera steady.' });
  }

  return { passed: issues.length === 0, issues };
}

/**
 * Blur estimate: variance of the Laplacian over the aligned crop.
 *
 * Computed on the **112×112 aligned crop**, never the source frame. Laplacian variance
 * scales with resolution, so measuring the source would silently loosen the gate for
 * high-megapixel cameras and tighten it for webcams — the same face would pass on one
 * device and fail on another.
 */
export function laplacianVariance(crop: ImageData): number {
  const { width, height, data } = crop;
  const grey = new Float64Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const r = data[i * 4] as number;
    const g = data[i * 4 + 1] as number;
    const b = data[i * 4 + 2] as number;
    grey[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  const values: number[] = [];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      // 4-neighbour Laplacian kernel.
      const lap =
        4 * (grey[i] as number) -
        (grey[i - 1] as number) -
        (grey[i + 1] as number) -
        (grey[i - width] as number) -
        (grey[i + width] as number);
      values.push(lap);
    }
  }

  if (values.length === 0) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / values.length;
}

/** Mean luminance of the aligned crop, 0–255. */
export function meanBrightness(crop: ImageData): number {
  const { data } = crop;
  let sum = 0;
  const pixels = data.length / 4;
  for (let i = 0; i < pixels; i++) {
    sum +=
      0.299 * (data[i * 4] as number) +
      0.587 * (data[i * 4 + 1] as number) +
      0.114 * (data[i * 4 + 2] as number);
  }
  return pixels === 0 ? 0 : sum / pixels;
}
