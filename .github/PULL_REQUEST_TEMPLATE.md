<!--
Conventional Commits in the title, e.g.
  feat(api): section gallery endpoint, scoped by model version
If this PR needs a paragraph of architectural justification, it needs an ADR instead —
see docs/adr/.
-->

## What and why

<!-- What changed, and what problem it solves. Link the issue if there is one. -->

## How it was verified

<!-- What you actually ran, and what it said. Not what should pass in principle. -->

- [ ] `pnpm lint && pnpm typecheck && pnpm test`
- [ ] `cd ml-eval && make check` — if `ml-eval/` changed
- [ ] `cd apps/mobile && flutter analyze && flutter test` — if `apps/mobile/` changed
- [ ] Tried it by hand, in the app

## The non-negotiables

Confirm each, or say why it doesn't apply. These are [CLAUDE.md](../CLAUDE.md) rules —
each one is a correctness or a legal problem, not a style preference.

- [ ] **No biometric data added** — no face photos, crops, embedding dumps, or datasets
- [ ] **No embeddings, crops, or photos** reachable from logs, crash reports, or analytics
- [ ] **No path that stores biometrics without a consent check upstream**
- [ ] **No path that writes an attendance record without human confirmation**
- [ ] **`model_version` is carried everywhere** it needs to be; no cross-version matching
- [ ] Matching stays **section-scoped**, never institution-wide
- [ ] Thresholds come from **server config keyed by model version** — not a client constant
- [ ] `audit_logs` grants unchanged (if changed: **two reviewers**, and say why here)

## ML changes only

- [ ] Eval-harness report attached, passing the gates in
      [`metrics-definitions.md`](../docs/metrics-definitions.md) §4 and §6
- [ ] Golden fixtures regenerated if preprocessing or the model changed
- [ ] Parity green on **both** the TypeScript and Dart stacks

<!-- Paste the report or link it. Benchmark numbers from a paper are not evidence. -->

## Reviewers

<!--
1 reviewer normally.
2 for auth, biometric, sync, or audit paths — and for any migration touching audit_logs.
-->

## Docs

- [ ] Docs updated, or no doc change needed
- [ ] [`docs/status.md`](../docs/status.md) updated if this completes or invalidates
      something it claims
