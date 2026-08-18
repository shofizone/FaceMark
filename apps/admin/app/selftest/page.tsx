'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { modelInfo } from '@/lib/face/embed';
import { cosine } from '@/lib/face/match';
import { processFrame, snapshot, warmUp } from '@/lib/face/pipeline';

/**
 * Diagnostics for the browser pipeline.
 *
 * Needs no login and no database, so when the demo misbehaves this page answers the
 * first question — is the pipeline itself working, or is it the API? It is also what
 * `scripts/verify-pipeline.mjs` drives in headless Chromium, which is how the pipeline
 * gets verified for real rather than on the strength of a passing typecheck.
 */
interface Check {
  label: string;
  ok: boolean | null;
  detail: string;
}

export default function SelfTestPage() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [checks, setChecks] = useState<Check[]>([]);
  const [phase, setPhase] = useState<'idle' | 'running' | 'done' | 'failed'>('idle');
  const [stage, setStage] = useState('');

  const push = useCallback((check: Check) => setChecks((prev) => [...prev, check]), []);

  const run = useCallback(async () => {
    setChecks([]);
    setPhase('running');

    try {
      for (const [label, path] of [
        ['Embedding model served', '/models/w600k_mbf.onnx'],
        ['Landmarker model served', '/models/face_landmarker.task'],
        ['ORT WASM served', '/ort/ort-wasm-simd-threaded.wasm'],
        ['MediaPipe WASM served', '/mediapipe/wasm/vision_wasm_internal.wasm'],
      ] as const) {
        const response = await fetch(path, { method: 'HEAD' });
        push({
          label,
          ok: response.ok,
          detail: response.ok
            ? `${((Number(response.headers.get('content-length')) || 0) / 1e6).toFixed(1)} MB`
            : `HTTP ${response.status} — run \`pnpm --filter @facemark/admin fetch:model\``,
        });
      }

      const warmStart = performance.now();
      await warmUp(setStage);
      push({
        label: 'Pipeline warm-up',
        ok: true,
        detail: `${Math.round(performance.now() - warmStart)} ms`,
      });

      const info = modelInfo();
      push({
        label: 'Model config',
        ok: info.dim === 512,
        detail: `${info.modelVersion} · ${info.dim}-d ${info.dtype}`,
      });

      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 1280, height: 720 },
      });
      const video = videoRef.current;
      if (!video) throw new Error('video element missing');
      video.srcObject = stream;
      await video.play();
      await new Promise((r) => setTimeout(r, 700));

      push({
        label: 'Camera stream',
        ok: video.videoWidth > 0,
        detail: `${video.videoWidth}×${video.videoHeight}`,
      });

      const started = performance.now();
      const faces = await processFrame(snapshot(video), { enforceQuality: false });
      const elapsed = Math.round(performance.now() - started);
      stream.getTracks().forEach((t) => t.stop());

      push({
        label: 'Detect + align + embed ran',
        ok: true,
        detail: `${faces.length} face(s) in ${elapsed} ms`,
      });

      const first = faces[0];
      if (first?.embedding) {
        const v = first.embedding;
        let norm = 0;
        for (const x of v) norm += x * x;
        norm = Math.sqrt(norm);

        push({
          label: 'Aligned crop is 112×112',
          ok: first.crop.width === 112 && first.crop.height === 112,
          detail: `${first.crop.width}×${first.crop.height}`,
        });
        push({ label: 'Embedding is 512-d', ok: v.length === 512, detail: `${v.length}-d` });
        push({
          label: 'Embedding is L2-normalised',
          ok: Math.abs(norm - 1) < 1e-3,
          detail: `|v| = ${norm.toFixed(6)}`,
        });
        push({
          label: 'cosine(v, v) = 1',
          ok: Math.abs(cosine(v, v) - 1) < 1e-4,
          detail: cosine(v, v).toFixed(6),
        });
      } else {
        push({
          label: 'No face in frame',
          ok: null,
          detail: 'Detector loaded and ran. Point a face at the camera and run again.',
        });
      }

      setPhase('done');
    } catch (error) {
      push({
        label: 'Pipeline failed',
        ok: false,
        detail: error instanceof Error ? `${error.message}` : String(error),
      });
      setPhase('failed');
    }
  }, [push]);

  /**
   * Run the pipeline over uploaded images instead of the camera.
   *
   * Two images of the same person should score near 1, two different people much
   * lower. That comparison is the only thing that actually demonstrates the embeddings
   * are meaningful — a 512-d vector of the right shape and norm proves the plumbing
   * works and nothing about whether it recognises anyone.
   */
  const runOnFiles = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return;
      setChecks([]);
      setPhase('running');

      try {
        await warmUp(setStage);

        const results: { name: string; embedding: Float32Array }[] = [];
        for (const file of Array.from(files)) {
          const image = await loadImage(file);
          const faces = await processFrame(image, { enforceQuality: false });
          const first = faces[0];

          push({
            label: `Detected in ${file.name}`,
            ok: faces.length > 0,
            detail:
              faces.length > 0
                ? `${faces.length} face(s) · crop ${first?.crop.width}×${first?.crop.height}`
                : 'no face found',
          });

          if (first?.embedding) results.push({ name: file.name, embedding: first.embedding });
        }

        if (results.length > 0) {
          const v = results[0]!.embedding;
          let norm = 0;
          for (const x of v) norm += x * x;
          push({ label: 'Embedding is 512-d', ok: v.length === 512, detail: `${v.length}-d` });
          push({
            label: 'Embedding is L2-normalised',
            ok: Math.abs(Math.sqrt(norm) - 1) < 1e-3,
            detail: `|v| = ${Math.sqrt(norm).toFixed(6)}`,
          });
          push({
            label: 'Self-similarity is 1',
            ok: Math.abs(cosine(v, v) - 1) < 1e-4,
            detail: cosine(v, v).toFixed(6),
          });
        }

        // Every pair, reported without judgement — the page has no way to know which
        // uploads are the same person. Interpreting the numbers is the operator's job,
        // and the thresholds are shown alongside so the comparison is easy.
        for (let i = 0; i < results.length; i++) {
          for (let j = i + 1; j < results.length; j++) {
            const a = results[i]!;
            const b = results[j]!;
            const score = cosine(a.embedding, b.embedding);
            const verdict =
              score >= 0.45 ? 'would auto-accept' : score >= 0.25 ? 'uncertain' : 'unknown';
            push({
              label: `${a.name} vs ${b.name}`,
              ok: null,
              detail: `cosine ${score.toFixed(4)} → ${verdict}`,
            });
          }
        }

        setPhase('done');
      } catch (error) {
        push({
          label: 'Pipeline failed',
          ok: false,
          detail: error instanceof Error ? error.message : String(error),
        });
        setPhase('failed');
      }
    },
    [push],
  );

  // Expose the app's own embed path so `scripts/generate-goldens.mjs` pins what the
  // app actually does, rather than a reimplementation that could drift from it.
  useEffect(() => {
    (window as unknown as Record<string, unknown>).__facemarkEmbed = async (
      image: ImageData,
    ) => {
      await warmUp();
      const { embed } = await import('@/lib/face/embed');
      return embed(image);
    };
  }, []);

  useEffect(() => {
    void run();
  }, [run]);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Pipeline self-test</h1>
        <p className="mt-1 text-sm text-neutral-400">
          No login, no database. Answers whether the browser pipeline works before you go
          looking at the API.
        </p>
      </header>

      <div className="flex items-center gap-3">
        <button
          onClick={run}
          disabled={phase === 'running'}
          className="rounded bg-emerald-600 px-4 py-2 text-sm font-medium disabled:opacity-40"
        >
          {phase === 'running' ? stage || 'Running…' : 'Run again'}
        </button>
        <label className="cursor-pointer rounded border border-neutral-700 px-4 py-2 text-sm">
          Test with images…
          <input
            data-testid="file-input"
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => void runOnFiles(e.target.files)}
          />
        </label>

        <span data-testid="phase" className="text-sm text-neutral-500">
          {phase}
        </span>
      </div>

      <ul data-testid="checks" className="divide-y divide-neutral-800 rounded border border-neutral-800">
        {checks.map((check, i) => (
          <li key={i} data-ok={String(check.ok)} className="flex gap-3 px-4 py-3 text-sm">
            <span className="w-4">{check.ok === null ? 'ℹ' : check.ok ? '✓' : '✗'}</span>
            <span className="w-64 shrink-0">{check.label}</span>
            <span className="text-neutral-500">{check.detail}</span>
          </li>
        ))}
      </ul>

      <video ref={videoRef} playsInline muted className="w-full max-w-md rounded border border-neutral-800" />
    </div>
  );
}

/** Decode an uploaded file into an <img> the pipeline can read pixels from. */
function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`could not decode ${file.name}`));
    };
    image.src = url;
  });
}
