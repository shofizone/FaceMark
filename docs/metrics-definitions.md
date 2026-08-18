# Metric Definitions

Every accuracy number in this project means exactly one thing. This file is that
definition. If a report, a PR, or a conversation uses a metric name, it means what is
written here. Changing a definition requires an ADR.

---

## 1. The unit of comparison

A **comparison** is one (probe embedding, gallery template) pair scored by cosine
similarity. Because each student has ~7 templates, a single probe face against a
40-student section produces ~280 comparisons.

A **trial** is one (probe face, gallery student) decision, scored as the **max**
similarity across that student's active templates. One probe against a 40-student
section produces 40 trials: 1 genuine, 39 impostor.

**All headline metrics are computed over trials, not comparisons.** Max-over-templates
is what the product actually does, so it is what we measure.

## 2. FAR and TAR

Scoping is **within-section** ([ADR-0006](adr/0006-section-scoped-galleries.md)).
Impostor trials are sampled from students enrolled in the *same* section as the probe.

| Metric | Definition |
|---|---|
| `FAR(t)` | impostor trials with score ≥ t, divided by all impostor trials |
| `TAR(t)` | genuine trials with score ≥ t, divided by all genuine trials |
| `FRR(t)` | `1 − TAR(t)` |
| `EER` | the rate where `FAR(t) = FRR(t)` |
| `TAR@FAR=x` | `TAR(t*)` where `t*` is the smallest threshold with `FAR(t*) ≤ x` |

`FAR ≤ 0.1%` therefore means **per-trial**: for any given (face, non-matching student)
pair, a 1-in-1000 chance of a false accept.

## 3. The number that actually matters: expected false accepts per session

Per-trial FAR is the right calibration metric and the wrong communication metric. A
40-student class where all 40 are photographed produces 40 × 39 = 1,560 impostor
trials per session.

```
E[false accepts per session] ≈ n_faces × (n_students − 1) × FAR
```

At FAR = 0.1% and a 40-student class: **≈ 1.56 false accepts per session.**

That is unacceptable, and it is invisible if you only report per-trial FAR. Two things
reduce it, and both must be reported:

1. **The uncertain band.** A false accept whose score falls between `T_reject` and
   `T_accept` is routed to teacher review, not written as a record
   ([ADR-0002](adr/0002-dual-threshold-decisions.md)). Only false accepts scoring
   ≥ `T_accept` become silent errors.
2. **One-to-one assignment.** Group mode's joint assignment
   ([ADR-0010](adr/0010-unknown-sink-in-assignment.md)) suppresses most impostor wins,
   because the genuine student usually claims the slot at a higher score.

Every eval report therefore states three numbers, not one:

| Reported metric | Meaning |
|---|---|
| `TAR@FAR=0.1%` (per trial) | the calibration number, comparable to literature |
| `E[silent false accepts / 40-student session]` | impostor trials scoring ≥ `T_accept`, after assignment |
| `E[uncertain faces / 40-student session]` | the teacher-taps cost of the safety margin |

**Product gate:** `E[silent false accepts / session] < 0.1` — under one silent error
per ten sessions. This, not per-trial FAR, is the number to defend to an institution.

## 4. Stratification (required in every report)

Aggregate numbers hide the failures that matter. Every report stratifies by:

- **Face size** in the aligned crop: `<64px`, `64–96px`, `96–128px`, `≥128px`.
  This is the group-mode back-row proxy: the further back a student sits, the fewer
  pixels their face occupies, and accuracy falls with it.
- **Demographic strata** as defined in the collection protocol (skin tone via a
  documented scale, apparent gender, age band, eyewear, facial hair, head covering).
  Reported for any stratum with ≥ 30 genuine trials; smaller strata are listed as
  under-sampled rather than silently merged.
- **Lighting condition**: window-backlit, overhead fluorescent, mixed, dim.
- **Session gap**: same-day vs. cross-session probes — a template ages, and a probe
  taken weeks later is the honest test.

**Fairness gate:** no stratum's `TAR@FAR=0.1%` may fall more than
**1.5 percentage points** below the aggregate. A stratum with too few samples to judge
fails the gate as *unmeasured*, not as *passed*.

## 5. Group-mode first-pass resolution

```
first_pass_resolution = students correctly auto-matched at ≥ T_accept
                        ────────────────────────────────────────────
                        students actually present and visible in ≥1 shot
```

Students present but not visible in any shot (fully occluded, back turned) are excluded
from the denominator and reported separately as **capture coverage**. Conflating the
two hides whether the problem is the model or the photographer.

## 6. Threshold recommendation

The harness recommends `T_accept` and `T_reject` with **bootstrap 95% confidence
intervals** (1000 resamples over students, not over trials — trials within a student are
not independent).

- `T_accept` = smallest t where the *upper* CI bound of `FAR(t)` ≤ 0.1%.
  Using the upper bound, not the point estimate, is what stops a lucky validation split
  from shipping a threshold that fails in production.
- `T_reject` = the point where `TAR(t)` ≥ 99.5% — below this, a genuine match is so
  unlikely that showing the face to the teacher as a candidate wastes their attention.
- Sink cost for group-mode assignment is derived from `T_reject`; the formula and its
  validation live with the assignment implementation.

A threshold recommendation from fewer than 30 students is reported as **provisional**
and may not be shipped.

## 7. Latency

Measured on a physical mid-range Android (Snapdragon 6-series class), device at
**thermal steady state after 3 consecutive group captures** — not from cold. Cold-start
numbers are reported separately and are not the budget.

Percentiles, not means: `p50` and `p95` for every stage (detect, align, embed, match).
Every budget in this project is a `p95` budget, never a mean.
