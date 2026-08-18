/**
 * Embedding: aligned crop → 512-d vector, via ONNX Runtime Web.
 *
 * Every preprocessing constant is read from `@facemark/model-config`, never written
 * here. That package is the one definition shared by this pipeline, the server, and the
 * eval harness — a constant copied into this file is a constant that will drift, and
 * drift here is invisible (ADR-0007).
 */

import * as ort from 'onnxruntime-web';

import preprocessing from '@facemark/model-config/preprocessing.json';
import { l2Normalise } from './match';

export interface ModelInfo {
  modelVersion: string;
  dim: number;
  dtype: string;
}

let session: ort.InferenceSession | null = null;
let loading: Promise<ort.InferenceSession> | null = null;

export const MODEL_URL = '/models/w600k_mbf.onnx';

/**
 * WASM served from our own origin, copied out of node_modules by `fetch:model`.
 *
 * Not a CDN. A pinned CDN URL drifts from the installed package the moment the
 * dependency updates, and ORT's failure mode for mismatched glue/binary is to hang
 * rather than throw — which presents as a button stuck on "Working…" forever.
 */
ort.env.wasm.wasmPaths = '/ort/';
// Single-threaded avoids needing SharedArrayBuffer, which needs COOP/COEP headers.
ort.env.wasm.numThreads = 1;

export async function initEmbedder(): Promise<ort.InferenceSession> {
  if (session) return session;
  // Concurrent callers share one load rather than racing to build several sessions.
  if (loading) return loading;

  loading = (async () => {
    try {
      const created = await ort.InferenceSession.create(MODEL_URL, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
      session = created;
      return created;
    } catch (cause) {
      loading = null;
      throw new Error(
        `Could not load the embedding model from ${MODEL_URL}. ` +
          'Run `pnpm --filter @facemark/admin fetch:model` — the weights and the ONNX ' +
          'Runtime WASM are not committed to the repository.',
        { cause },
      );
    }
  })();

  return loading;
}

export function modelInfo(): ModelInfo {
  return {
    modelVersion: preprocessing.model_version,
    dim: preprocessing.output.dim,
    dtype: preprocessing.input.dtype,
  };
}

/** The pixel data a crop must expose. Structural, so tests need no browser `ImageData`. */
export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

/**
 * Convert an aligned RGBA crop into the model's input values.
 *
 * Pure and browser-free on purpose: this is the function the golden parity fixture
 * pins, and it must be runnable in a plain Node test on one side and a plain Dart test
 * on the other. Layout, channel order and normalisation all come from model-config.
 *
 * The channel order is the classic parity bug — InsightFace's reference code reads BGR
 * through OpenCV, so a port that feeds it RGB gets embeddings that look entirely
 * plausible and match nobody.
 */
export function preprocessToFloat32(crop: RgbaImage): Float32Array {
  const { width: cropWidth, height: cropHeight, data } = crop;
  const { width, height, channel_order: channelOrder, layout } = preprocessing.input;

  if (cropWidth !== width || cropHeight !== height) {
    throw new Error(`crop is ${cropWidth}x${cropHeight}, model expects ${width}x${height}`);
  }

  const mean = preprocessing.normalisation.mean;
  const std = preprocessing.normalisation.std;
  const pixels = width * height;
  const tensor = new Float32Array(3 * pixels);

  // Source RGBA offsets for the model's expected channel order.
  const order = channelOrder === 'BGR' ? [2, 1, 0] : [0, 1, 2];
  const planar = layout === 'NCHW';

  for (let i = 0; i < pixels; i++) {
    for (let c = 0; c < 3; c++) {
      const source = data[i * 4 + (order[c] as number)] as number;
      const value = (source - (mean[c] as number)) / (std[c] as number);
      if (planar) {
        tensor[c * pixels + i] = value;
      } else {
        tensor[i * 3 + c] = value;
      }
    }
  }

  return tensor;
}

/** Wrap the preprocessed values in the tensor shape the graph declares. */
export function cropToTensor(crop: RgbaImage): ort.Tensor {
  const { width, height, layout } = preprocessing.input;
  const shape = layout === 'NCHW' ? [1, 3, height, width] : [1, height, width, 3];
  return new ort.Tensor('float32', preprocessToFloat32(crop), shape);
}

/** Embed one aligned crop. Returns an L2-normalised vector, so dot product is cosine. */
export async function embed(crop: ImageData): Promise<Float32Array> {
  const instance = await initEmbedder();
  const input = cropToTensor(crop);

  const inputName = instance.inputNames[0];
  const outputName = instance.outputNames[0];
  if (!inputName || !outputName) throw new Error('model exposes no input/output binding');

  const result = await instance.run({ [inputName]: input });
  const output = result[outputName];
  if (!output) throw new Error('model produced no output');

  const raw = output.data as Float32Array;
  const expected = preprocessing.output.dim;
  if (raw.length !== expected) {
    // ADR-0005: dim is a property of the model version. A mismatch means model-config
    // and the loaded weights disagree, and every vector produced from here would be
    // silently incomparable with the gallery.
    throw new Error(
      `model returned ${raw.length}-d, model-config declares ${expected}-d — ` +
        'these must agree before any template is written',
    );
  }

  return preprocessing.output.l2_normalise ? l2Normalise(raw) : raw;
}

/** Embed several crops. Sequential: ORT Web has one session and no batching benefit here. */
export async function embedAll(crops: ImageData[]): Promise<Float32Array[]> {
  const out: Float32Array[] = [];
  for (const crop of crops) out.push(await embed(crop));
  return out;
}
