# FaceMark — Repository Conventions

AI-powered classroom attendance. A teacher photographs the room; on-device face
recognition drafts an attendance sheet; the teacher confirms it.

This file is the working agreement for anyone — human or AI agent — writing code here.

**Read before working here:**

- [`docs/status.md`](docs/status.md) — what works, what doesn't, what is unresolved
- [`docs/getting-started.md`](docs/getting-started.md) — how to run it
- [`docs/DEMO-SCOPE.md`](docs/DEMO-SCOPE.md) — what this build deliberately omits
- [`docs/adr/`](docs/adr/) — decisions, and why
- [`docs/metrics-definitions.md`](docs/metrics-definitions.md) — what every accuracy
  number means
- [`docs/consent/`](docs/consent/) — consent artifacts and the abbreviated DPIA
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — workflow, review requirements, standards

---

## The rules that are not negotiable

These encode decisions already made. Violating one is not a style disagreement; it is
a correctness or a legal problem.

1. **No biometric data in this repository. Ever.** No face photos, no crops, no
   embedding dumps, no validation datasets. `.gitignore` blocks the obvious paths and CI
   fails the build if anything appears under `ml-eval/data/` — that is a safety net, not
   permission to try. The golden fixtures are deterministic synthetic patterns, not faces.

2. **No embeddings, face crops, or photos in logs, crash reports, or analytics.**
   Scrubbing rules are tested, not assumed. Until the tests exist, telemetry stays off.

3. **Consent before capture, always.** No consent record → non-biometric fallback.
   There is no code path that embeds a photo without a consent check upstream, and the
   check happens *inside* the write transaction so it cannot be raced.

4. **The system proposes, the teacher disposes.** No attendance record is ever
   auto-committed. If you find yourself writing a code path that creates an attendance
   record without a human confirmation, stop.

5. **Never match across model versions.** `model_version` is mandatory everywhere. A
   client whose bundled model has no matching gallery refuses to match — it does not
   degrade gracefully. ([ADR-0005](docs/adr/0005-model-versioning.md))

6. **Match per section, never institution-wide.**
   ([ADR-0006](docs/adr/0006-section-scoped-galleries.md))

7. **Two thresholds, not one.** The band between `T_reject` and `T_accept` is
   *uncertain* and goes to the teacher. Thresholds come from server config keyed by
   model version — never a constant in client code, never hand-tuned.
   ([ADR-0002](docs/adr/0002-dual-threshold-decisions.md))

8. **`audit_logs` is append-only at the DB grant level.** Any migration touching those
   grants needs two reviewers. ([ADR-0008](docs/adr/0008-append-only-audit-log.md))

9. **No model or threshold ships without an eval-harness report attached to the PR**,
   passing the gates in [`metrics-definitions.md`](docs/metrics-definitions.md) §4 and
   §6. Benchmark paper numbers are not evidence about our population.

10. **All inference in isolates.** The UI thread never blocks. (The demo mobile app
    violates this and says so — it is the first thing to fix.)

---

## Layout

```text
apps/
  api/          NestJS 10+ — modular monolith, Prisma
  admin/        Next.js 15 App Router, Tailwind v4 — enrollment + browser pipeline
  mobile/       Flutter 3.44 — teacher app, ONNX Runtime on device
packages/
  model-config/ Preprocessing constants + golden vectors (all stacks read this)
ml-eval/        Python eval harness — the model/threshold gate
docs/
  adr/          Architecture Decision Records
  runbooks/     Ops procedures
  consent/      Consent form, data-handling plan, abbreviated DPIA
```

`ml-eval/` and `apps/mobile/` are deliberately outside the JS workspace. They have their
own toolchains and their own CI jobs, and `ml-eval/` outlives any individual application.

## Commands

```bash
pnpm install            # JS workspace
pnpm dev                # api + admin in dev
pnpm lint && pnpm typecheck && pnpm test
pnpm build

cd ml-eval
make setup              # venv + deps
make test               # pytest
make check              # ruff + mypy + pytest

cd apps/mobile
flutter analyze && flutter test
```

Full setup, including the model assets and the database:
[`docs/getting-started.md`](docs/getting-started.md).

## Conventions

- **TypeScript** `strict: true`, no `any`, no non-null `!` outside tests.
- **Dart** `analysis_options.yaml` with `strict-casts` and `strict-raw-types`.
- **Python** ruff + mypy strict; type hints on every public function.
- **Validation at every boundary.** Zod on TS boundaries, class-validator on Nest DTOs.
  Never trust a payload because it came from our own client.
- **Comments explain why, not what.** A comment that records a decision, a trap, or a bug
  that was actually hit earns its place. A comment restating the line below it does not.
- **Trunk-based**, short-lived branches. PR review mandatory: 1 reviewer, **2 for auth,
  biometric, sync, or audit paths**.
- **Conventional Commits**; CHANGELOG is generated, not hand-written.
- **ADR for every significant decision.** If a PR needs a paragraph of justification in
  its description, it needs an ADR instead.

## Definition of Done

Code + tests + docs + telemetry + reviewed. ML changes additionally require an
eval-harness report attached to the PR.

## Working protocol

- **Plan before non-trivial work.** State the approach, get agreement, then write code.
- **Keep [`docs/status.md`](docs/status.md) true.** If a change completes something that
  file lists as missing, or invalidates something it claims works, update it in the same
  PR. A status document nobody updates is decoration.
- When a documented assumption turns out to be wrong, fix the document and say so.
- Uncertainty about a biometric, consent, or audit decision is a stop-and-ask, not a
  judgement call.
