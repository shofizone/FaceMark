# Dataset directory

**Nothing in here is committed.** `.gitignore` excludes `ml-eval/data/**`.

Real validation data — embeddings derived from consented student photographs — is
access-controlled and stored out-of-band. It never enters git history, not even
briefly, not even in a branch that gets deleted. Git history is forever and biometric
data is not deletable from it.

## Expected layout

```
data/<dataset-name>/
  embeddings.npy    float32 (N, D), L2-normalised, one row per face
  manifest.csv      one row per face, aligned with embeddings.npy row order
  meta.json         model_version, embedding dim, collection date, consent ref
```

### `manifest.csv` columns

| Column | Required | Meaning |
|---|---|---|
| `face_id` | yes | unique per row |
| `student_id` | yes | subject identity; `UNKNOWN_*` for non-enrolled faces in group shots |
| `section_id` | yes | scopes matching ([ADR-0006](../../docs/adr/0006-section-scoped-galleries.md)) |
| `role` | yes | `template` (enrollment gallery) or `probe` (query face) |
| `capture` | yes | `individual` or `group` |
| `face_px` | yes | face height in pixels in the aligned crop |
| `lighting` | yes | `backlit` / `overhead` / `mixed` / `dim` |
| `session_id` | yes | capture session; used for cross-session drift analysis |
| `shot_id` | group only | which photo within the session, for assignment simulation |
| `skin_tone` | yes | documented scale value — see the collection protocol |
| `apparent_gender` | yes | as recorded in the collection protocol |
| `age_band` | yes | |
| `eyewear`, `facial_hair`, `head_covering` | yes | `true`/`false` |

Stratification columns beyond these are picked up automatically — any extra column is
available to `--strata`.

## Consent

No embedding enters this directory without a consent record referenced in `meta.json`.
See [`docs/consent/`](../../docs/consent/) for the consent and data-handling artifacts
that must exist before any of this is collected.

## Synthetic data

`make demo` generates `data/synthetic/` — Gaussian vectors with a controlled
genuine/impostor separation. It exercises every code path in the harness and contains
no faces. Use it to develop against before real data exists, and to prove a harness
change did not alter the metrics.
