import Link from 'next/link';

export default function Home() {
  return (
    <div className="space-y-10">
      <section className="space-y-4">
        <h1 className="text-3xl font-semibold tracking-tight">
          The system drafts. The teacher confirms.
        </h1>
        <p className="max-w-2xl text-neutral-400">
          Point a camera at a room. Faces are detected, aligned, and embedded{' '}
          <strong className="text-neutral-200">in this browser</strong> — no image ever
          leaves the machine — then matched against the section&apos;s gallery. What comes
          back is a draft attendance sheet, not a verdict.
        </p>
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        <Link
          href="/enroll"
          className="rounded-lg border border-neutral-800 p-5 transition hover:border-emerald-700"
        >
          <h2 className="font-medium">Enroll a student →</h2>
          <p className="mt-2 text-sm text-neutral-400">
            Capture 5–6 shots. Bad ones are rejected at capture time with a specific
            reason, while the person is still in front of you.
          </p>
        </Link>

        <Link
          href="/attendance"
          className="rounded-lg border border-neutral-800 p-5 transition hover:border-emerald-700"
        >
          <h2 className="font-medium">Take attendance →</h2>
          <p className="mt-2 text-sm text-neutral-400">
            Photograph the room. Get matched, uncertain, and not-recognised rows. Fix
            anything wrong, then confirm.
          </p>
        </Link>
      </section>

      <section className="space-y-3 rounded-lg border border-neutral-800 p-5">
        <h2 className="font-medium">Three things worth watching for</h2>
        <dl className="space-y-3 text-sm text-neutral-400">
          <div>
            <dt className="text-neutral-200">Amber rows are the point.</dt>
            <dd>
              Scores between two thresholds are <em>uncertain</em> and go to you. A single
              threshold would turn those into confident, silent mistakes.
            </dd>
          </div>
          <div>
            <dt className="text-neutral-200">Walk a stranger into frame.</dt>
            <dd>
              They come back &ldquo;not recognised&rdquo;, not marked present as the
              nearest student. The assignment step is allowed to decline.
            </dd>
          </div>
          <div>
            <dt className="text-neutral-200">Nothing is saved until you confirm.</dt>
            <dd>
              Absences are written explicitly, attributed to you — never inferred from a
              missing row.
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
