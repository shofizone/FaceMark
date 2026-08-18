# facemark-eval

The evaluation harness. **This is the gate for every model and threshold change in
FaceMark**, for as long as the system runs.

No embedding model, anti-spoof model, or threshold value ships unless a report from
this package passes the gates on the institution's own validation data. Benchmark paper
numbers are not evidence about our students, in our classrooms.

## Quick start

```bash
make setup     # venv + deps
make check     # ruff + mypy + pytest
make demo      # synthetic dataset → full report, no real faces involved
```

`make demo` is the fastest way to see what the harness produces. It generates Gaussian
vectors with a controlled difficulty profile and runs the complete pipeline, writing
`reports/synthetic.md`. The demo deliberately **fails some gates** — a demo that always
passes teaches nothing about what the gates catch.

## Running against real data

```bash
facemark-eval run --dataset data/pilot-2026-09 --profile ship --out reports/r.md
```

Exits non-zero on any gate failure, so CI can gate a merge on it directly.

| Profile | TAR@FAR=0.1% | Provisional thresholds | Empty uncertain band |
|---|---|---|---|
| `phase0` | ≥ 98% | allowed | allowed |
| `ship` | ≥ 99% | rejected | rejected |

Dataset format: [`data/README.md`](data/README.md).
Metric definitions: [`../docs/metrics-definitions.md`](../docs/metrics-definitions.md).

## What it computes

| Module | Responsibility |
|---|---|
| `dataset` | Load + validate; L2-normalise on load regardless of what the producer claims |
| `trials` | Section-scoped, max-over-templates trials — what the product actually does |
| `metrics` | FAR / TAR / ROC / EER / bootstrap, all tie-safe and conservative |
| `thresholds` | `T_accept` / `T_reject` with bootstrap CIs over **subjects** |
| `session` | Expected silent false accepts per 40-student session |
| `strata` | Per-demographic, per-face-size, per-lighting accuracy |
| `assignment` | Reference Hungarian-with-unknown-sink (ADR-0010) |
| `gates` | Pass/fail, `phase0` and `ship` profiles |
| `report` | The Markdown artifact attached to the release PR |

## Three decisions worth knowing about

**Trials, not comparisons.** A trial is one (probe face, gallery *student*) pair scored
as the max over that student's ~7 templates, within one section. That is what the
product does, so it is what we measure. Scoring per-comparison would report a number
that describes no system anyone is building.

**The bootstrap resamples subjects, not trials.** One face contributes hundreds of
correlated impostor trials, and a subject the model finds hard contributes uniformly
high ones. Resampling trials would understate the uncertainty badly — which is precisely
how a threshold that looks safe on the validation split fails in production. `T_accept`
is the 95th percentile of that bootstrap, not the point estimate.

**Under-sampled strata fail, they do not pass.** A demographic group with fewer than 30
genuine trials is reported as `UNMEASURED` and fails the fairness gate. "We couldn't
measure it" must never render as a green check.

## Never put real face data in git

`data/` is git-ignored in full. Embeddings derived from student photographs are
access-controlled and stored out-of-band. Git history is permanent; biometric data is
not deletable from it. See [`../CLAUDE.md`](../CLAUDE.md) rule 1.
