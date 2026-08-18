'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { api, encodeVector, type GalleryResponse } from '@/lib/api';
import { modelInfo } from '@/lib/face/embed';
import { processFrame, snapshot, type CapturedFace } from '@/lib/face/pipeline';
import { CameraView, Login, PipelineBanner, useSession, usePipeline } from '../_components';

const TARGET_SHOTS = 6;

export default function EnrollPage() {
  const { ready, error: authError } = useSession();
  const pipeline = usePipeline();
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [gallery, setGallery] = useState<GalleryResponse | null>(null);
  const [studentId, setStudentId] = useState('');
  const [captures, setCaptures] = useState<CapturedFace[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { modelVersion, dim, dtype } = modelInfo();

  useEffect(() => {
    if (!ready) return;
    const sectionId = process.env.NEXT_PUBLIC_SECTION_ID ?? '';
    api
      .gallery(sectionId, modelVersion)
      .then((g) => {
        setGallery(g);
        setStudentId(g.students[0]?.studentId ?? '');
      })
      .catch((e: unknown) => setError(String(e)));
  }, [ready, modelVersion]);

  const capture = useCallback(async () => {
    const video = videoRef.current;
    if (!video) return;

    setBusy(true);
    setError(null);
    try {
      // Enrollment enforces the quality gate: these templates define the gallery
      // forever, so a bad one degrades every future match for this student.
      const faces = await processFrame(snapshot(video), { enforceQuality: true });

      if (faces.length === 0) {
        setError('No face detected — move into frame.');
      } else if (faces.length > 1) {
        setError(`${faces.length} faces in frame — enroll one person at a time.`);
      } else {
        const face = faces[0] as CapturedFace;
        if (!face.quality.passed) {
          setError(face.quality.issues.map((i) => i.message).join(' '));
        } else {
          setCaptures((prev) => [...prev, face]);
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const grantConsent = useCallback(async () => {
    if (!studentId) return;
    setBusy(true);
    setError(null);
    try {
      await api.grantConsent(studentId);
      setStatus('Consent recorded. Templates can now be stored for this student.');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [studentId]);

  const save = useCallback(async () => {
    if (!studentId || captures.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      for (const capture of captures) {
        if (!capture.embedding) continue;
        await api.createTemplate(studentId, {
          vector: encodeVector(capture.embedding),
          modelVersion,
          dim,
          dtype,
        });
      }
      setStatus(`Saved ${captures.length} templates.`);
      setCaptures([]);
    } catch (e) {
      // The most likely failure is the consent gate, and it deserves a plain
      // explanation rather than a raw 403.
      const message = e instanceof Error ? e.message : String(e);
      setError(
        message.includes('consent')
          ? `${message} — grant consent for this student first.`
          : message,
      );
    } finally {
      setBusy(false);
    }
  }, [studentId, captures, modelVersion, dim, dtype]);

  if (!ready) return <Login error={authError} />;

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Enroll</h1>
        <p className="mt-1 text-sm text-neutral-400">
          Capture {TARGET_SHOTS} shots. Vary your expression and angle slightly between
          them — a gallery of six identical photos is really a gallery of one.
        </p>
        <p className="mt-2 text-sm text-amber-400">
          Try saving before granting consent. The template is refused — there is no code
          path that stores biometric data without a consent record upstream.
        </p>
      </header>

      <PipelineBanner state={pipeline} />

      <div className="flex flex-wrap items-center gap-3">
        <select
          value={studentId}
          onChange={(e) => setStudentId(e.target.value)}
          className="rounded border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm"
        >
          {gallery?.students.map((s) => (
            <option key={s.studentId} value={s.studentId}>
              {s.name}
            </option>
          ))}
        </select>

        <button
          onClick={capture}
          disabled={busy || !pipeline.ready}
          className="rounded bg-emerald-600 px-4 py-2 text-sm font-medium disabled:opacity-40"
        >
          {busy ? 'Detecting…' : `Capture (${captures.length}/${TARGET_SHOTS})`}
        </button>

        <button
          onClick={grantConsent}
          disabled={busy || !studentId}
          className="rounded border border-amber-700 px-4 py-2 text-sm text-amber-300 disabled:opacity-40"
        >
          Grant consent
        </button>

        <button
          onClick={save}
          disabled={busy || captures.length === 0}
          className="rounded border border-neutral-700 px-4 py-2 text-sm disabled:opacity-40"
        >
          Save templates
        </button>
      </div>

      {error && (
        <p className="rounded border border-red-800 bg-red-950/40 px-4 py-3 text-sm text-red-300">
          {error}
        </p>
      )}
      {status && (
        <p className="rounded border border-emerald-800 bg-emerald-950/40 px-4 py-3 text-sm text-emerald-300">
          {status}
        </p>
      )}

      <CameraView ref={videoRef} />

      {captures.length > 0 && (
        <div className="flex flex-wrap gap-3">
          {captures.map((c, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={i}
              src={c.preview}
              alt={`Capture ${i + 1}`}
              className="h-24 w-24 rounded border border-emerald-800"
            />
          ))}
        </div>
      )}

      <p className="text-xs text-neutral-500">
        Model <code>{modelVersion}</code> · {dim}-d {dtype} · embedding computed in this
        browser; the photograph is never uploaded.
      </p>
    </div>
  );
}
