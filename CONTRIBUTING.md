# Contributing to FaceMark

Thanks for looking. This is a face-recognition system used on students, so a few of the
rules here are stricter than you may be used to. They are stricter on purpose.

**Read first:** [`CLAUDE.md`](CLAUDE.md) — ten non-negotiable rules. Violating one is not a
style disagreement; it is a correctness or a legal problem. Then
[`docs/status.md`](docs/status.md) for what works and what is unresolved, and
[`docs/DEMO-SCOPE.md`](docs/DEMO-SCOPE.md) for what is deliberately missing.

---

## The three rules that get a PR closed on sight

1. **No biometric data in the repository.** No face photos, no crops, no embedding dumps,
   no validation datasets — not in a test fixture, not in a comment, not "temporarily".
   `.gitignore` and a CI check block the obvious paths. They are a safety net, not
   permission. If you need test data, generate a deterministic synthetic pattern the way
   `packages/model-config/golden/` does.

2. **No code path that stores biometrics without a consent check upstream, and none that
   writes an attendance record without a human confirming it.** These are rules 3 and 4 in
   CLAUDE.md. If your change adds either, the design is wrong, not the rule.

3. **No new model, threshold, or preprocessing constant without an
   [`ml-eval`](ml-eval/) report attached to the PR**, passing the gates in
   [`metrics-definitions.md`](docs/metrics-definitions.md) §4 and §6. Numbers from a
   paper are not evidence about a real population. Thresholds are never hand-tuned in
   client code.

## Good first contributions

The demo has honest gaps, listed in
[README § Known limitations](README.md#known-limitations) and the phase tracker. Genuinely
useful work, roughly easiest first:

- Documentation fixes — especially anywhere these docs are wrong or stale.
- CRUD screens for institutions / users / students / sections — unbuilt.
- The lookalike-detection job. The `always_confirm` path is wired and tested; nothing
  populates it.
- Structured logging + Sentry **with scrubbing tests**. The tests are the point: rule 2
  says scrubbing is tested, not assumed.
- A permissively-licensed replacement for the face model, with an eval report. This
  unblocks any real use of the project — see [`NOTICE`](NOTICE).
- Measuring the cross-stack detector gap (MediaPipe vs ML Kit). Currently the largest
  unknown in the system.

## Setup

[`docs/getting-started.md`](docs/getting-started.md). Short version:

```bash
pnpm install && docker compose up -d
cp apps/api/.env.example apps/api/.env
cp apps/admin/.env.example apps/admin/.env.local
pnpm --filter @facemark/api prisma:deploy && pnpm --filter @facemark/api db:seed
pnpm --filter @facemark/admin fetch:model
pnpm dev
```

## Before you open a PR

```bash
pnpm lint && pnpm typecheck && pnpm test    # JS workspace
cd ml-eval && make check                    # if you touched ml-eval
cd apps/mobile && flutter analyze && flutter test   # if you touched mobile
```

The API tests need a running Postgres. They are not mocked, because the guarantees they
assert — that the application role cannot `UPDATE` or `DELETE` `audit_logs` — exist only
in the database.

## Code standards

| Stack | Rules |
|---|---|
| TypeScript | `strict: true`. No `any`. No non-null `!` outside tests. |
| Dart | `analysis_options.yaml` with `strict-casts` and `strict-raw-types`. |
| Python | ruff + mypy `--strict`. Type hints on every public function. |

**Validate at every boundary.** Zod on TS boundaries, `class-validator` on Nest DTOs.
Never trust a payload because it came from our own client.

**Comments explain *why*, not *what*.** Look at the existing code: the comments that earn
their place record a decision, a trap, or a bug that was actually hit. `// increment i`
does not. If a comment would be obvious from the line below it, delete it.

## Commits and PRs

[Conventional Commits](https://www.conventionalcommits.org/). The CHANGELOG is generated,
so the commit message is the changelog entry.

```
feat(api): section gallery endpoint, scoped by model version
fix(mobile): ML Kit landmarks were in image space, not preview space
docs: correct the LAN-IP instructions for the Flutter app
```

Trunk-based, short-lived branches off `main`.

**Review requirements:**

| Touching | Reviewers |
|---|---|
| Anything | 1 |
| **auth, biometric, sync, or audit paths** | **2** |
| A migration altering `audit_logs` grants | **2**, and CI will block it until then ([ADR-0008](docs/adr/0008-append-only-audit-log.md)) |

A PR description that needs a paragraph of architectural justification needs an
[ADR](docs/adr/) instead. Copy the format of an existing one; they are short on purpose.

**Definition of done:** code + tests + docs + telemetry + reviewed + deployed to staging.
ML changes additionally require the eval report.

## When you are unsure

Uncertainty about a **biometric, consent, or audit** decision is a stop-and-ask, not a
judgement call. Open an issue or a draft PR and ask. Nobody will mind.

If a documented assumption turns out to be wrong, amend the doc in the same PR and say so
in [`docs/status.md`](docs/status.md). A document nobody updates is decoration.

## Reporting problems

- **Security vulnerability** → [`SECURITY.md`](SECURITY.md). Do not open a public issue.
- **Suspected privacy or data-handling problem** → also `SECURITY.md`. Treat it as a
  vulnerability.
- **Anything else** → a GitHub issue. Include what you ran, what happened, and what you
  expected.

## License

Contributions are licensed under [Apache-2.0](LICENSE), per §5 of the license. By opening
a PR you confirm you have the right to contribute the code.
