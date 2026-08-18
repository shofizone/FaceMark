# Status

What works today, what doesn't, and what is known to be unresolved. Written so you can
judge the project without running it.

**Short version:** the full loop works end to end against a real database. It is a
demonstration of an architecture, not a deployable product, and the gap between those two
things is listed below rather than glossed over.

---

## Works today

Verified end to end — enroll in the browser, match on a phone, confirm a roster:

| | |
|---|---|
| **Browser pipeline** | MediaPipe FaceLandmarker → 5-point ArcFace alignment → 112×112 → ONNX Runtime Web (`w600k_mbf`, 512-d) → cosine vs the section gallery → Hungarian with unknown sink → roster → teacher confirms |
| **Flutter teacher app** | The same pipeline on a physical device, ML Kit for detection, the **same** `.onnx` file through ONNX Runtime |
| **API** | Auth (JWT + rotating refresh with reuse detection + device binding), consent gate, template storage, section-scoped galleries, session open/confirm, threshold config |
| **Database** | 15 tables, append-only `audit_logs` enforced by grants *and* a trigger, tombstones for consent revocation, integrity CHECKs on decision/confidence combinations |
| **Eval harness** | Trials, metrics, bootstrap thresholds, per-stratum accuracy, gate profiles, Markdown report |
| **Cross-stack parity** | TypeScript and Dart produce a byte-identical input tensor, `fnv1a32 = 49a7e3d2`, enforced in CI on both stacks |

Behaviours verified over HTTP against a real Postgres:

| Behaviour | Result |
|---|---|
| Store a template before consent | `403` — refused |
| Store a template after consent | `201` |
| Gallery for a model version with no templates | `modelVersionAvailable: false` — client must refuse to match |
| Confirm a session, 1 resolved of 10 | 1 `PRESENT/AUTO_MATCH`, 9 `ABSENT/TEACHER_CONFIRMED_ABSENT` |
| Revoke consent | template erased, `DELETE` tombstone retained |
| Re-enroll after revocation | `403` — consent was revoked too |

Try each of those yourself; they are the design, not the decoration.
[`getting-started.md`](getting-started.md) says how.

---

## Not built

No schedule attached to any of these — this is a demo, and what it does not do is as
important to state as what it does.

**Sync and offline.** No outbox, no delta sync, no push-triggered gallery refresh, no
session recovery. The gallery endpoint returns the full gallery; deltas are a sync concern
and went with it. A classroom with bad wifi is a problem this build has not solved.

**Anti-spoofing.** None. A printed photo or a phone screen will pass. No liveness
challenge, no red-team protocol.

**Admin completeness.** No CRUD screens for institutions, users, students, courses, or
sections — use the seed and Prisma Studio. No reports, no CSV/PDF export, and no audit-log
viewer. The audit log still *records* everything; there is simply no screen for reading it.

**Lookalike detection.** The `always_confirm` flag is wired end to end and tested, so a
flagged student's matches always go to the teacher. Nothing populates the flag yet.

**Observability.** No structured logging shipped anywhere, no Sentry, and therefore no
tested scrubbing rules. Since the rule is that scrubbing is *tested* and not assumed,
telemetry stays off until the tests exist.

**Isolates on mobile.** Inference runs on the main isolate. Fine for a handful of faces,
visibly janky for a classroom. This is the first thing to fix if the app grows up.

**Queue.** Embedding runs inline. Redis is in `docker-compose.yml` for later; nothing
reads it.

---

## Known risks and honest gaps

### The model licence forbids commercial use

The bundled weights are InsightFace `buffalo_s` (`w600k_mbf`) — non-commercial research
only. Fine for a demo or a portfolio piece; not fine for a product. Any commercial use
needs permissively-licensed weights, and the replacement must clear the `ship` gate in
[`ml-eval`](../ml-eval/) before it is trusted. See [`../NOTICE`](../NOTICE).

### Thresholds are provisional

`T_accept = 0.45`, `T_reject = 0.25`, `sink_score = 0.25` are **hand-picked so the demo has
something to run with**. No evaluation report backs them. The API says so in every
response (`provisional: true`) and the UI surfaces it, because a threshold that looks
official and isn't is worse than an obviously temporary one.

Real values come from the harness, run on collected data, where `T_accept` is the 95th
percentile of a bootstrap over *subjects* — never hand-tuned, and never a constant in
client code.

### Cross-stack detector mismatch — unmeasured

The browser detects faces with MediaPipe; the phone uses ML Kit. Different models,
slightly different landmarks, slightly different crops, slightly different embeddings.

Measured on identical images, impostor pairs differ by up to **~0.03 cosine**
(−0.0791 browser vs −0.0512 phone). Both stacks still decide correctly and both sit far
below `T_reject`, so the demo is unaffected.

**But enrollment happens in the admin panel and matching happens on the phone**, so every
real match is cross-stack. The genuine-pair penalty is **unmeasured**, and it comes
straight out of the margin above `T_accept`.

The golden fixture cannot close this: it pins *crop → tensor*, not *photo → crop*.

Two ways out, and choosing between them needs an eval report:

1. One detector everywhere — in practice MediaPipe on both, since ML Kit has no browser build
2. Keep both, and calibrate `T_accept` on cross-stack pairs specifically

**Do not deploy this without resolving it.** It is the largest single unknown in the
system, and a good contribution.

### Accuracy on real classrooms is unknown

No validation study has been run. Every accuracy claim you could make about this code
today is a claim about a synthetic dataset or a handful of adults. Benchmark numbers from
a paper are not evidence about your population, in your lighting, at your seating
distances — which is exactly why the harness exists and why it is wired to fail loudly.

### Demo-grade auth

Access tokens live in `sessionStorage` in the browser and in memory on mobile. Mobile
credentials are `--dart-define` constants. Production wants httpOnly cookies,
Keychain/Keystore, and real device binding.

### Test coverage gaps

- On-device detection and inference are **not** covered by CI: ML Kit ships no arm64
  simulator slice, so the full mobile pipeline needs physical hardware.
- `packages/model-config/golden/synthetic-112-embedding.json` is generated but not
  asserted by any test, so nothing catches a swapped or corrupted model file. Wiring that
  in needs a decision about how CI obtains the weights.

---

## Whose face you may use

This matters more than anything else on this page.

**Permitted:** your own face. Synthetic vectors (`cd ml-eval && make demo`). Adults who
have explicitly agreed, informally, and understand what you are doing.

**Not permitted:** anyone in a teaching relationship with whoever runs the system.

The moment a real student's face is photographed, every consent obligation in
[`consent/`](consent/) becomes a prerequisite — a lawful basis, a completed DPIA, a
retention limit with a named owner, a working erasure path — **before** the photo is
taken, not after.

That line is not about how polished the software is. It is about the power asymmetry
between an institution and a student it grades. Ten friends who said yes is not that
situation; one lecture theatre is.

This paragraph exists because in six months it may be the only thing standing between a
convenient shortcut and an unlawful dataset.

---

## A note on terminology

Some documents here — the consent artifacts, the collection protocol, the harness's gate
profiles — refer to a **validation study**, sometimes labelled `phase0`. It means one
specific thing: an offline study that measures whether the accuracy targets are reachable
on a real population, run *before* the system is trusted with anything, and capable of
concluding that it isn't. The gate profiles in
[`../ml-eval`](../ml-eval/) encode its pass criteria; the accuracy definitions are in
[`metrics-definitions.md`](metrics-definitions.md).

## Where to look next

| | |
|---|---|
| Run it | [`getting-started.md`](getting-started.md) |
| What the demo deliberately omits, and why | [`DEMO-SCOPE.md`](DEMO-SCOPE.md) |
| Why anything is built the way it is | [`adr/`](adr/) |
| What an accuracy number means | [`metrics-definitions.md`](metrics-definitions.md) |
| Contributing | [`../CONTRIBUTING.md`](../CONTRIBUTING.md) |
