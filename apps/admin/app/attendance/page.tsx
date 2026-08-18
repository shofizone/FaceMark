'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { api, decodeVector, type GalleryResponse, type ThresholdResponse } from '@/lib/api';
import { modelInfo } from '@/lib/face/embed';
import { decideGroup, type FaceDecision } from '@/lib/face/match';
import { processFrame, snapshot, type CapturedFace } from '@/lib/face/pipeline';
import { CameraView, Login, PipelineBanner, useSession, usePipeline } from '../_components';

type Status = 'PRESENT' | 'ABSENT';

interface Row {
  studentId: string;
  name: string;
  state: FaceDecision['state'] | 'not-captured';
  score: number | null;
  status: Status;
  /** True once the teacher has changed this row — it stops being an AUTO_MATCH. */
  overridden: boolean;
  forcedReason?: string;
}

export default function AttendancePage() {
  const { ready, error: authError } = useSession();
  const pipeline = usePipeline();
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [gallery, setGallery] = useState<GalleryResponse | null>(null);
  const [thresholds, setThresholds] = useState<ThresholdResponse | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [unknownFaces, setUnknownFaces] = useState<CapturedFace[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const { modelVersion } = modelInfo();
  const sectionId = process.env.NEXT_PUBLIC_SECTION_ID ?? '';

  useEffect(() => {
    if (!ready) return;
    Promise.all([api.gallery(sectionId, modelVersion), api.thresholds(modelVersion)])
      .then(([g, t]) => {
        setGallery(g);
        setThresholds(t);
        setRows(
          g.students.map((s) => ({
            studentId: s.studentId,
            name: s.name,
            state: 'not-captured' as const,
            score: null,
            status: 'ABSENT' as Status,
            overridden: false,
          })),
        );
      })
      .catch((e: unknown) => setError(String(e)));
  }, [ready, sectionId, modelVersion]);

  const templates = useMemo(
    () =>
      gallery?.templates.map((t) => ({
        studentId: t.studentId,
        vector: decodeVector(t.vector),
      })) ?? [],
    [gallery],
  );

  const capture = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !gallery || !thresholds) return;

    // ADR-0005: a client whose model has no matching gallery refuses to match. It does
    // not fall back to "close enough" — there is no such thing across model versions.
    if (!gallery.modelVersionAvailable) {
      setError(
        `No templates for model ${modelVersion} in this section. Enroll someone first, ` +
          'or the client cannot match at all.',
      );
      return;
    }

    setBusy(true);
    setError(null);
    try {
      // Attendance does NOT enforce the quality gate — a back-row face is worth a
      // low-confidence attempt, and the uncertain band already routes it to review.
      const faces = await processFrame(snapshot(video), { enforceQuality: false });
      const embeddings = faces
        .map((f) => f.embedding)
        .filter((e): e is Float32Array => e !== null);

      const decisions = decideGroup(
        embeddings,
        gallery.students.map((s) => ({
          studentId: s.studentId,
          name: s.name,
          alwaysConfirm: s.alwaysConfirm,
        })),
        templates,
        { tAccept: thresholds.tAccept, tReject: thresholds.tReject },
      );

      setUnknownFaces(
        decisions.filter((d) => d.state === 'unknown').map((d) => faces[d.faceIndex] as CapturedFace),
      );

      setRows((prev) =>
        prev.map((row) => {
          const decision = decisions.find((d) => d.studentId === row.studentId);
          if (!decision) return row;
          return {
            ...row,
            state: decision.state,
            score: decision.score,
            // Only a confident match is pre-filled as present. Uncertain stays absent
            // until the teacher says otherwise — the draft never guesses in its own
            // favour.
            status: decision.state === 'matched' ? 'PRESENT' : row.status,
            overridden: false,
            forcedReason: decision.forcedReason,
          };
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [gallery, thresholds, templates, modelVersion]);

  const toggle = useCallback((studentId: string) => {
    setRows((prev) =>
      prev.map((r) =>
        r.studentId === studentId
          ? { ...r, status: r.status === 'PRESENT' ? 'ABSENT' : 'PRESENT', overridden: true }
          : r,
      ),
    );
  }, []);

  const confirm = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const session = await api.openSession({
        sectionId,
        deviceId: process.env.NEXT_PUBLIC_DEVICE_ID ?? '',
        captureMode: 'GROUP',
        clock: { deviceMonotonicMs: Math.round(performance.now()), serverOffsetMs: 0, offsetAgeMs: 0 },
      });

      // Only present students are sent. Absences are materialised server-side against
      // the roster snapshot, attributed to the confirming teacher (ADR-0009).
      const present = rows.filter((r) => r.status === 'PRESENT');
      const payload = present.map((r) => {
        const auto = r.state === 'matched' && !r.overridden;
        return {
          recordId: crypto.randomUUID(),
          studentId: r.studentId,
          status: 'PRESENT' as const,
          decisionSource: auto ? ('AUTO_MATCH' as const) : ('TEACHER_OVERRIDE' as const),
          confidence: auto ? Number((r.score ?? 0).toFixed(5)) : null,
        };
      });

      const outcome = await api.confirmSession(session.id, payload);
      setResult(`Saved — ${outcome.present} present, ${outcome.absent} absent.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [rows, sectionId]);

  if (!ready) return <Login error={authError} />;

  const counts = {
    matched: rows.filter((r) => r.state === 'matched').length,
    uncertain: rows.filter((r) => r.state === 'uncertain').length,
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Take attendance</h1>
          <p className="mt-1 text-sm text-neutral-400">
            {counts.matched} matched · {counts.uncertain} need your eyes ·{' '}
            {unknownFaces.length} not recognised
          </p>
        </div>
        <div className="flex gap-3">
          <button
            onClick={capture}
            disabled={busy || !pipeline.ready}
            className="rounded bg-emerald-600 px-4 py-2 text-sm font-medium disabled:opacity-40"
          >
            {busy ? 'Detecting…' : 'Capture room'}
          </button>
          <button
            onClick={confirm}
            disabled={busy || rows.length === 0}
            className="rounded border border-neutral-700 px-4 py-2 text-sm disabled:opacity-40"
          >
            Confirm
          </button>
        </div>
      </header>

      <PipelineBanner state={pipeline} />

      {thresholds?.provisional && (
        <p className="rounded border border-amber-800 bg-amber-950/30 px-4 py-3 text-sm text-amber-300">
          <strong>Provisional thresholds.</strong> {thresholds.source}. Real values come
          from an eval-harness report on collected data — these are good enough to
          demonstrate the behaviour, not to trust.
        </p>
      )}

      {error && (
        <p className="rounded border border-red-800 bg-red-950/40 px-4 py-3 text-sm text-red-300">
          {error}
        </p>
      )}
      {result && (
        <p className="rounded border border-emerald-800 bg-emerald-950/40 px-4 py-3 text-sm text-emerald-300">
          {result}
        </p>
      )}

      <CameraView ref={videoRef} />

      {unknownFaces.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-medium text-neutral-300">
            Not recognised — on nobody&apos;s roster
          </h2>
          <div className="flex flex-wrap gap-3">
            {unknownFaces.map((f, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={i}
                src={f.preview}
                alt="Unrecognised face"
                className="h-20 w-20 rounded border border-neutral-700 opacity-70"
              />
            ))}
          </div>
          <p className="text-xs text-neutral-500">
            These were declined rather than matched to the nearest student. Nobody is
            marked present because of them.
          </p>
        </section>
      )}

      <table className="w-full text-sm">
        <thead className="text-left text-xs uppercase tracking-wide text-neutral-500">
          <tr>
            <th className="pb-2">Student</th>
            <th className="pb-2">State</th>
            <th className="pb-2">Score</th>
            <th className="pb-2 text-right">Attendance</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.studentId} className={`border-t border-neutral-800 ${tint(row.state)}`}>
              <td className="py-2">{row.name}</td>
              <td className="py-2 text-neutral-400">
                {label(row.state)}
                {row.forcedReason === 'always_confirm' && (
                  <span className="ml-2 text-xs text-amber-400">lookalike — always confirm</span>
                )}
              </td>
              <td className="py-2 font-mono text-xs text-neutral-500">
                {row.score === null ? '—' : row.score.toFixed(3)}
              </td>
              <td className="py-2 text-right">
                <button
                  onClick={() => toggle(row.studentId)}
                  className={`rounded px-3 py-1 text-xs ${
                    row.status === 'PRESENT'
                      ? 'bg-emerald-700 text-emerald-50'
                      : 'border border-neutral-700 text-neutral-400'
                  }`}
                >
                  {row.status === 'PRESENT' ? 'Present' : 'Absent'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function label(state: Row['state']): string {
  return {
    matched: 'Matched',
    uncertain: 'Needs review',
    unknown: 'Not found',
    'not-captured': 'Not captured',
  }[state];
}

function tint(state: Row['state']): string {
  return {
    matched: 'bg-emerald-950/20',
    uncertain: 'bg-amber-950/30',
    unknown: '',
    'not-captured': '',
  }[state];
}
