# FaceMark

**AI-powered classroom attendance that a teacher confirms, never one that decides.**

A teacher photographs the room. Faces are detected, aligned, and embedded **on the
device** — no image ever leaves it — then matched against that section's enrolled
students. What comes back is a *draft* attendance sheet: matched, uncertain, and
not-recognised rows. The teacher fixes what's wrong and confirms. Only then does an
attendance record exist.

[![api](https://github.com/shofizone/facemark/actions/workflows/api.yml/badge.svg)](https://github.com/shofizone/facemark/actions/workflows/api.yml)
[![admin](https://github.com/shofizone/facemark/actions/workflows/admin.yml/badge.svg)](https://github.com/shofizone/facemark/actions/workflows/admin.yml)
[![mobile](https://github.com/shofizone/facemark/actions/workflows/mobile.yml/badge.svg)](https://github.com/shofizone/facemark/actions/workflows/mobile.yml)
[![ml-eval](https://github.com/shofizone/facemark/actions/workflows/ml-eval.yml/badge.svg)](https://github.com/shofizone/facemark/actions/workflows/ml-eval.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

> **⚠️ Status: working demo, not a product.**
> The full loop runs end to end — enroll in the browser, match on a phone, confirm a
> roster, all against a real database. It is **not** deployable as-is: the bundled face
> model is licensed for non-commercial research only, and the consent, sync, and
> anti-spoofing work the design calls for is not built yet. See
> [`docs/status.md`](docs/status.md) for what works, what doesn't, and what is unresolved,
> and [`docs/DEMO-SCOPE.md`](docs/DEMO-SCOPE.md) for what was cut and why.

---

## Why this repository is different

There are many face-attendance projects. Most of them are a face-recognition demo with a
database attached. The parts that make this one worth reading are the parts that are
usually missing:

**A two-threshold decision, not one.** A single similarity cutoff turns every hard case
into a confident, silent mistake. Here, scores between `T_reject` and `T_accept` are
*uncertain* and go to the teacher as amber rows. The system is designed to be able to say
"I don't know." ([ADR-0002](docs/adr/0002-dual-threshold-decisions.md))

**A stranger cannot be marked present.** Group matching is a Hungarian assignment with an
explicit *unknown sink*, so an unenrolled face in frame is reported as not-recognised
rather than absorbed into the nearest student.
([ADR-0010](docs/adr/0010-unknown-sink-in-assignment.md))

**An evaluation harness that gates the model.** No model and no threshold ships without a
report from [`ml-eval/`](ml-eval/) passing explicit accuracy gates
([`metrics-definitions.md`](docs/metrics-definitions.md)). Thresholds come from
server-side config keyed by model version — never a constant in client code, never
hand-tuned.

**Byte-for-byte cross-stack parity, enforced in CI.** The browser (TypeScript) and the
phone (Dart) must produce an identical input tensor from the same crop, verified against a
golden fixture on both stacks. Preprocessing drift between two stacks degrades accuracy
silently, in a way that looks exactly like "the model isn't good enough" — and sends you
hunting in the wrong place for weeks.
([ADR-0007](docs/adr/0007-server-canonical-embedding.md))

**An audit log the application cannot rewrite.** `audit_logs` is append-only at the
Postgres *grant* level, plus a trigger that stops even the schema owner. There is a test
proving the app role genuinely cannot `UPDATE` or `DELETE` it.
([ADR-0008](docs/adr/0008-append-only-audit-log.md))

**Consent is a gate, not a checkbox.** Enrollment is refused with a `403` if no consent
record exists, and the check runs *inside* the write transaction so a revocation cannot be
raced. Revocation erases the biometrics and writes a tombstone first, so a device that was
offline at the time can still learn to forget. Attendance history survives; the face does
not. (The sync layer that consumes those tombstones is not built yet — the tombstones
are written today.)

**Absence is derived, never assumed.** Nobody is marked absent because they weren't
matched. Absences materialise when the teacher closes the session.
([ADR-0009](docs/adr/0009-absence-is-derived-at-session-close.md))

---

## How it works

```text
CLIENT — a browser tab, or Flutter on a phone

  camera / photo
    → face detection            MediaPipe (web) · ML Kit (mobile)
    → 5-point ArcFace align     → 112×112 crop
    → embedding                 ONNX Runtime · w600k_mbf → 512-d, L2-normalised
    → cosine similarity         against this section's gallery only
    → Hungarian assignment      with an unknown sink
    → dual threshold            matched / uncertain / not-recognised
    → ROSTER UI                 the teacher edits, then confirms
                                ↑ nothing is stored before this point

       preprocessing constants for the whole client come from
       packages/model-config — one definition, three stacks

       │
       │   only embeddings and decisions cross the network.
       │   no image, ever.
       ↓

API (NestJS)                         POSTGRES
  consent gate                         face_templates (vectors)
  section-scoped galleries      ──►    sessions, attendance_records
  model-version pinning                audit_logs (append-only, DB-enforced)
  thresholds from config               gallery_mutations (tombstones)
  session open / confirm
```

Face recognition is **closed-set matching with a frozen model**: enrollment inserts
vectors, recognition is nearest-neighbour search. Nothing is trained, so roster changes
take effect immediately. ([ADR-0001](docs/adr/0001-closed-set-matching.md))

---

## Quickstart

Gets you a working browser demo — enroll a face, take attendance, confirm — in about five
minutes. For prerequisites, mobile setup, and troubleshooting, see
**[`docs/getting-started.md`](docs/getting-started.md)**.

```bash
git clone https://github.com/shofizone/facemark.git
cd facemark

# 1. Dependencies (Node 22+, pnpm 11+, Docker)
pnpm install

# 2. Postgres on :5433 and Redis on :6380 — non-default ports, so anything
#    you already run locally is left alone
docker compose up -d

# 3. Database schema, roles, grants, and a demo section of 10 students
cp apps/api/.env.example apps/api/.env
pnpm --filter @facemark/api prisma:deploy
pnpm --filter @facemark/api db:seed

# 4. Model weights and WASM runtimes into apps/admin/public/ (~17 MB, not committed)
pnpm --filter @facemark/admin fetch:model

# 5. Two terminals
cp apps/admin/.env.example apps/admin/.env.local
pnpm --filter @facemark/api dev      # → http://localhost:3001/api/v1
pnpm --filter @facemark/admin dev    # → http://localhost:3000
```

Open <http://localhost:3000> and sign in as `admin@facemark.test` / `devpassword123`.

| Page | What to do |
|---|---|
| <http://localhost:3000/selftest> | **Start here if anything is broken.** Runs the whole browser pipeline with no login and no database, so it tells you whether the problem is the pipeline or the API. |
| `/enroll` | Grant consent for a seeded student, then capture 6 shots of **your own face**. Bad captures are rejected at capture time with a specific reason. |
| `/attendance` | Photograph yourself — ideally with someone unenrolled beside you. Watch the roster draft itself, then confirm it. |

Use your own face, or an adult who has explicitly agreed. **Not a student's.** The reason
that line is absolute is in [`docs/status.md`](docs/status.md#whose-face-you-may-use).

---

## Repository layout

```text
apps/
  api/            NestJS 10 · Prisma · Postgres — consent, galleries, sessions, audit
  admin/          Next.js 15 · Tailwind v4 — enrollment and the browser demo pipeline
  mobile/         Flutter 3.44 — the teacher app, ONNX inference on device
packages/
  model-config/   Preprocessing constants + golden vectors. All three stacks read this.
ml-eval/          Python evaluation harness — the model and threshold gate
docs/
  adr/            Architecture Decision Records — the decisions, and why
  runbooks/       Ops procedures
  consent/        Consent form, data-handling plan, DPIA
```

`ml-eval/` and `apps/mobile/` sit outside the pnpm workspace on purpose: separate
toolchains, separate CI jobs, and `ml-eval/` outlives any individual application.

## Documentation

| You want to | Read |
|---|---|
| **Run it** | [`docs/getting-started.md`](docs/getting-started.md) |
| Know what works and what doesn't | [`docs/status.md`](docs/status.md) |
| Call the API | [`docs/api-reference.md`](docs/api-reference.md) |
| Know what the demo deliberately omits | [`docs/DEMO-SCOPE.md`](docs/DEMO-SCOPE.md) |
| Understand a design choice | [`docs/adr/`](docs/adr/) |
| Interpret an accuracy number | [`docs/metrics-definitions.md`](docs/metrics-definitions.md) |
| Collect a validation dataset lawfully | [`docs/validation-collection-protocol.md`](docs/validation-collection-protocol.md) · [`docs/consent/`](docs/consent/) |
| Contribute | [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`CLAUDE.md`](CLAUDE.md) |
| Report a vulnerability | [`SECURITY.md`](SECURITY.md) |

## Testing

```bash
pnpm lint && pnpm typecheck && pnpm test    # whole JS workspace
cd ml-eval && make check                    # ruff + mypy + pytest
cd apps/mobile && flutter test              # includes cross-stack parity
```

| Suite | Tests | Needs |
|---|---|---|
| API (`apps/api`) | 4 spec files | **a running Postgres** — the audit-log grant guarantees exist nowhere else, so they are not mocked |
| Browser pipeline (`apps/admin`) | 35 | nothing |
| Flutter (`apps/mobile`) | 45 | nothing — device coverage is a known gap, see below |
| Eval harness (`ml-eval`) | 58 | nothing |

Two verification steps do not run in CI and are worth knowing about:

- `node apps/admin/scripts/verify-pipeline.mjs` drives the real pipeline in headless
  Chromium — real WASM, real weights, a synthetic camera. It exists because the pipeline
  was once called "verified" on the strength of a green typecheck, and it did not work.
- On-device detection and inference need physical hardware: ML Kit ships no arm64
  simulator slice. Tracked in the phase tracker rather than papered over.

---

## Known limitations

Stated plainly, because a demo that hides these is worse than no demo.

1. **The model licence forbids commercial use.** InsightFace `buffalo_s` (`w600k_mbf`) is
   non-commercial research only. Shipping commercially means swapping the weights and
   re-clearing the `ml-eval` gate. See [`NOTICE`](NOTICE).
2. **Thresholds are provisional.** They have never been calibrated against a real
   population — the API tells the client so, via `provisional: true`.
3. **Cross-stack detector mismatch is unmeasured.** Enrollment uses MediaPipe in the
   browser; matching on the phone uses ML Kit. Impostor pairs differ by up to ~0.03
   cosine on identical images. The genuine-pair penalty is unknown, and it comes out of
   the margin above `T_accept`. Do not run a pilot without resolving this
   ([details](docs/status.md#cross-stack-detector-mismatch--unmeasured)).
4. **No anti-spoofing.** A printed photo will pass. It is the largest single piece of
   missing work.
5. **No offline sync.** No outbox, no delta sync, no session recovery — a classroom with
   bad wifi is a problem this build has not solved yet.
6. **Demo-grade auth.** Tokens live in `sessionStorage` (browser) and memory (mobile).
   Production wants httpOnly cookies and Keychain/Keystore.
7. **Accuracy on real classrooms is unknown.** The validation study — the entire
   go/no-go gate — has not been run. Benchmark numbers from a paper are not
   evidence about your students.

---

## ⚠️ Biometric data

This project handles face data — the highest-sensitivity data class it touches.

**No face photos, crops, embeddings, or validation datasets belong in this repository.**
`.gitignore` blocks the obvious paths and CI fails the build if anything appears under
`ml-eval/data/`. That is a safety net, not permission. The only fixtures in-repo are
deterministic synthetic patterns — not faces.

If you deploy this anywhere real, you are processing biometric data and you have legal
obligations under GDPR Article 9 or your local equivalent: a lawful basis, a DPIA, a
retention limit, and a working erasure path. [`docs/consent/`](docs/consent/) has the
drafts this project uses; they are drafts, not legal advice.

Consent from students to the institution that grades them is not obviously freely given.
That tension is documented rather than buried — see
[`docs/consent/phase-0-data-handling.md`](docs/consent/phase-0-data-handling.md) §2.4.

## License

Source code is [Apache-2.0](LICENSE). Third-party model weights are **not** — read
[`NOTICE`](NOTICE) before any commercial use.
