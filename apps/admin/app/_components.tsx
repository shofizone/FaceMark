'use client';

import { forwardRef, useEffect, useRef, useState } from 'react';

import { api, getToken, setToken } from '@/lib/api';

/** Demo login. Seeded credentials are printed by `pnpm --filter @facemark/api db:seed`. */
export function Login({ error }: { error: string | null }) {
  const [email, setEmail] = useState('admin@facemark.test');
  const [password, setPassword] = useState('devpassword123');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFailure(null);
    try {
      const { accessToken } = await api.login(email, password);
      setToken(accessToken);
      window.location.reload();
    } catch (e) {
      setFailure(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mx-auto max-w-sm space-y-4">
      <h1 className="text-xl font-semibold">Sign in</h1>
      {(error || failure) && (
        <p className="rounded border border-red-800 bg-red-950/40 px-3 py-2 text-sm text-red-300">
          {failure ?? error}
        </p>
      )}
      <input
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        className="w-full rounded border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm"
        placeholder="Email"
      />
      <input
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        className="w-full rounded border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm"
        placeholder="Password"
      />
      <button
        disabled={busy}
        className="w-full rounded bg-emerald-600 px-4 py-2 text-sm font-medium disabled:opacity-40"
      >
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}

export function useSession(): { ready: boolean; error: string | null } {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(getToken() !== null), []);
  return { ready, error: null };
}

export interface PipelineState {
  ready: boolean;
  stage: string;
  error: string | null;
}

/** Hard ceiling on warm-up. Past this something is wrong, and saying so beats spinning. */
const WARMUP_TIMEOUT_MS = 90_000;

/**
 * Load the face pipeline on mount and report progress.
 *
 * Deliberately eager. Loading lazily on first capture put ~20 MB behind a button that
 * showed only "Working…", so a slow load and a genuine hang looked identical — and one
 * was hiding the other.
 */
export function usePipeline(): PipelineState {
  const [state, setState] = useState<PipelineState>({
    ready: false,
    stage: 'Starting…',
    error: null,
  });

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const { warmUp } = await import('@/lib/face/pipeline');
        await Promise.race([
          warmUp((stage) => !cancelled && setState((s) => ({ ...s, stage }))),
          new Promise((_, reject) =>
            setTimeout(
              () => reject(new Error(`Timed out after ${WARMUP_TIMEOUT_MS / 1000}s`)),
              WARMUP_TIMEOUT_MS,
            ),
          ),
        ]);
        if (!cancelled) setState({ ready: true, stage: 'Ready', error: null });
      } catch (e) {
        if (!cancelled) {
          setState({
            ready: false,
            stage: 'Failed',
            error: e instanceof Error ? e.message : String(e),
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}

export function PipelineBanner({ state }: { state: PipelineState }) {
  if (state.error) {
    return (
      <p className="rounded border border-red-800 bg-red-950/40 px-4 py-3 text-sm text-red-300">
        <strong>Face pipeline failed to load.</strong> {state.error}
        <br />
        <span className="text-red-400/80">
          Most likely the runtime assets are missing — run{' '}
          <code>pnpm --filter @facemark/admin fetch:model</code>, then reload.
        </span>
      </p>
    );
  }

  if (!state.ready) {
    return (
      <p className="rounded border border-neutral-700 bg-neutral-900 px-4 py-3 text-sm text-neutral-300">
        <span className="mr-2 inline-block size-2 animate-pulse rounded-full bg-emerald-400" />
        {state.stage} — about 20 MB of model weights and WASM, served locally. First load
        only.
      </p>
    );
  }

  return null;
}

/** Webcam preview. The stream is stopped on unmount — a live camera light is alarming. */
export const CameraView = forwardRef<HTMLVideoElement>(function CameraView(_props, ref) {
  const [error, setError] = useState<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    let cancelled = false;

    navigator.mediaDevices
      .getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const video = typeof ref === 'object' && ref ? ref.current : null;
        if (video) {
          video.srcObject = stream;
          void video.play();
        }
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));

    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [ref]);

  if (error) {
    return (
      <p className="rounded border border-red-800 bg-red-950/40 px-4 py-3 text-sm text-red-300">
        Camera unavailable: {error}
      </p>
    );
  }

  return (
    <video
      ref={ref}
      playsInline
      muted
      className="w-full rounded-lg border border-neutral-800 bg-black"
    />
  );
});
