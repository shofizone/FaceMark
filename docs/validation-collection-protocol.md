# Validation Dataset Collection Protocol

**Status:** Draft — requires sign-off before collection begins
**Applies to:** the offline validation dataset only, never production data
**Prerequisite:** consent, institutional approval, a retention plan with a named owner,
and a model licence check — all complete. See [`consent/`](consent/).

The validation dataset decides whether a face-recognition attendance system is viable at
all on a given population. A dataset collected badly does not produce a wrong answer — it
produces a *confident* wrong answer, and nobody finds out until the system is in front of
real students. This protocol exists to make that failure mode unlikely.

Read alongside [`metrics-definitions.md`](metrics-definitions.md), which defines what
every number computed from this data will mean.

---

## 1. What the dataset has to be able to answer

Work backwards from the accuracy gates in [`metrics-definitions.md`](metrics-definitions.md)
and the `phase0` profile in [`../ml-eval`](../ml-eval/). Each
one constrains collection:

| Exit question | What the data must contain |
|---|---|
| TAR ≥ 98% @ FAR ≤ 0.1% on individual-scan faces | Individual captures, **from sessions other than the enrollment session** |
| Projected number clears the 99% ship bar | ≥ 30 subjects, 6–8 templates each, section-sized galleries |
| `E[silent false accepts / session] < 0.1` | Realistic gallery size (~40), realistic impostor pool |
| ≥ 85% first-pass resolution on group shots | Group shots with **per-face ground truth** |
| No stratum > 1.5pp below aggregate | ≥ 8 subjects in every stratum we intend to report |
| Sink cost calibration ([ADR-0010](adr/0010-unknown-sink-in-assignment.md)) | Group shots containing **non-enrolled faces** |
| Per-face embed p95 < 100 ms | Device benchmarking, not data — see §8 |

## 2. The rule that matters most

> **Enrollment templates and probe images must come from different days.**

If a student's templates and probes are captured in the same sitting, they share
hairstyle, clothing, lighting, camera, and expression. Similarity scores come out
0.05–0.15 higher than they will ever be in production. That single mistake is enough to
turn a NO-GO into a GO, and it is invisible in the report — the numbers look excellent.

Minimum: enrollment session, then probe sessions on **at least two other days**, ideally
spanning ≥ 2 weeks. Record `session_id` and the real date for every capture so the
harness can report the cross-session stratum separately.

## 3. Subjects

| Parameter | Target | Why |
|---|---|---|
| Total subjects | 40–60 | 30 is the floor for a shippable threshold; below that the harness marks it provisional |
| Per demographic stratum | ≥ 8 subjects | A stratum needs ≥ 30 genuine trials to be measurable; 8 subjects × 16 probes clears it with margin |
| Non-enrolled people in group shots | 4–8 | ADR-0010 sink calibration |

**Recruit for the strata you intend to report.** If the cohort is demographically
uniform, the fairness gate cannot be evaluated, and `ml-eval` will fail it as
*unmeasured* rather than passing it. That is the correct behaviour and it will block the
analysis time, so plan recruitment accordingly rather than discovering it at analysis
time.

**Deliberately include** subjects with glasses, heavy-framed glasses, facial hair,
head coverings, and makeup. These are the strata most likely to fail and therefore the
ones most worth measuring. Do not ask anyone to remove anything for the enrollment
capture — production will not be able to either.

## 4. Enrollment captures (templates)

6–8 per subject, in one session, on the capture device the admin panel will use.

Vary deliberately across the set:
- 3–4 frontal, neutral expression
- 1–2 with slight yaw (±15°)
- 1 smiling / talking
- 1 under different lighting from the rest

Each must pass the quality gates in
[`packages/model-config/preprocessing.json`](../packages/model-config/preprocessing.json).
Log rejections with their reason — the rejection rate is itself a finding, since
it predicts how painful real enrollment will be.

**Do not retake until the photo is flattering.** The operator's instinct is to collect
the best possible images; that produces a gallery which does not match reality. Collect
until the gates pass, then stop.

## 5. Probe captures

### 5.1 Individual scans

Per subject, per probe session: 4–6 captures, crossing lighting conditions.

### 5.2 Group shots — the hard part

This is what the product actually does, and it is where the study will find its problems.

**Seating.** Fill a real classroom to a realistic density. Rotate subjects between rows
across sessions so that the same people are not always in the back — otherwise face size
becomes confounded with identity, and the harness will report a face-size effect that is
really a person effect.

**Shooting positions.** From where a teacher would actually stand:
- front-centre (at the board)
- front-left and front-right (corners)
- mid-aisle

**Shots per session:** 2–4 wide shots per position, exactly as the app will prompt.
Capture at the resolution the app will use, not the camera's maximum.

**Non-enrolled faces.** Have 4–8 people who are *not* in any gallery present in some
shots — sitting among the students, walking past, standing at the side. This is not
optional: without them there is no data to calibrate the assignment sink against, and
the first time the system meets a visitor will be in production.

**Record per shot:** position, distance to front/back row, lighting condition, whether
window blinds were open, time of day.

### 5.3 Conditions to cover

Every subject should appear under at least three of:

| Condition | Notes |
|---|---|
| `overhead` | Standard fluorescent/LED classroom lighting |
| `backlit` | Windows behind the students — the classic failure case |
| `mixed` | Window light on one side, artificial on the other |
| `dim` | Blinds drawn, projector in use |

Projector-on is worth capturing explicitly: it is common, it is dim, and it casts
colour.

## 6. Ground truth labelling

**Every detected face in every group shot must be labelled** with a `student_id`, or
`UNKNOWN-nnn` for a non-enrolled person.

This is the most expensive and most-underestimated task in the whole study. Budget for it:
roughly 40 faces × 3 shots × 4 positions × 3 sessions ≈ 1,400 face labels. At ~10
seconds each with a decent tool, that is 4+ hours of careful work, and careless work
here corrupts every downstream number.

Rules:
- Label from the seating chart plus a per-session attendance list taken by hand. Do not
  label by eye from the photos alone.
- A face too occluded or too small for a human to identify with certainty is labelled
  `AMBIGUOUS` and **excluded from the denominator**, recorded separately as capture
  coverage ([`metrics-definitions.md`](metrics-definitions.md) §5). Guessing here
  manufactures errors that the model did not make.
- Two labellers on a 10% sample; disagreement above 2% means the process needs fixing
  before the remaining 90% is done.

## 7. Metadata recorded per face

Matches the manifest schema in [`ml-eval/data/README.md`](../ml-eval/data/README.md).

Demographic attributes are **self-reported by the subject** where possible, on the
consent form, not assigned by the operator. Skin tone uses the Monk Skin Tone scale
(`mst-1`..`mst-10`) with the reference card shown to the subject.

Record `apparent_gender` only in the categories the consent form offered, and permit
declining. A subject who declines is excluded from that stratum, not guessed at.

## 8. Device benchmarking (separate from the dataset)

Latency and thermal behaviour are measured on hardware, not derived from the dataset.

- Minimum: one low-end, one mid-range (Snapdragon 6-series class), one flagship Android;
  one iPhone.
- Measure **at thermal steady state, after 3 consecutive group captures** — not from
  cold. Cold numbers flatter the device and are not the budget.
- Report `p50` and `p95` per stage: detect, align, embed, match.
- Record ambient temperature and whether the device was plugged in. Both matter, and
  neither gets recorded unless someone writes it down.

**Flag this at sign-off:** any measurement above 60 ms per face is a schedule risk for
the group-capture latency budget, not merely an accuracy note. Forty faces at 60 ms is
already 2.4 s of pure inference before detection, alignment, or UI.

## 9. Producing embeddings

Use the canonical preprocessing from
[`packages/model-config/`](../packages/model-config/), with `status: VERIFIED`.

Embeddings must be produced by the **same pipeline production will use**. A validation
dataset embedded by a convenient Python script that differs from production is a dataset
that answers the wrong question.

Output format: [`ml-eval/data/README.md`](../ml-eval/data/README.md). Then:

```bash
cd ml-eval
facemark-eval run --dataset data/phase-0 --profile phase0 --out reports/phase-0.md
```

## 10. Data handling

Governed by [`consent/phase-0-data-handling.md`](consent/phase-0-data-handling.md).
In short: raw photos never enter this repository, never enter a personal device, and are
destroyed on the date stated on the consent form.

## 11. Checklist before collection starts

- [ ] Consent, institutional approval, retention plan with a named owner, licence check
- [ ] `packages/model-config/preprocessing.json` verified, `status: VERIFIED`
- [ ] Capture harness produces the manifest schema, tested on 2 volunteers end-to-end
- [ ] Seating charts prepared; hand attendance sheet per session
- [ ] Non-enrolled participants recruited and consented **as participants**
- [ ] Labelling tool ready; two labellers briefed
- [ ] Storage location provisioned with access control and logging
- [ ] Destruction date recorded in a calendar with an owner

## 12. Things that will go wrong

Written in advance so they are recognised rather than rationalised.

| Symptom | Likely cause | Do this |
|---|---|---|
| Accuracy suspiciously high (> 99.5% with no uncertain band) | Templates and probes from the same session | Check `session_id` distribution. Re-collect probes. |
| One stratum far below the rest | Genuine model bias, **or** that stratum was captured on a different day/device | Check for confounds before concluding bias |
| Back-row faces near 0% | Face pixel size below the model's floor | Record the pixel-size distribution — this is a *finding*, and it drives the group-mode scope decision |
| Very few uncertain-band faces | Validation set too easy | Verify hard conditions were actually captured |
| Label disagreement > 2% | Ambiguous faces being guessed at | Re-brief; expand the `AMBIGUOUS` category |

---

*Owner: name one before collection starts. An unowned destruction date is a retention
limit that will quietly not happen.*
