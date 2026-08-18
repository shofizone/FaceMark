# ADR-0001: Closed-set matching, no model training

**Status:** Accepted
**Date:** 2026-08-13
**Deciders:** product architecture

## Context

The system must identify students from a known, small, frequently-changing roster.
Two families of approach exist: train/fine-tune a classifier per institution (or per
section), or use a frozen general-purpose embedding model and do nearest-neighbour
search against a gallery of enrolled templates.

Rosters change mid-term. Students join, drop, and revoke consent. Any approach that
requires retraining to reflect a roster change puts a GPU job on the critical path of
an administrative action.

## Decision

The embedding model is **frozen**. We never train or fine-tune it.

- Enrollment = embed N photos → insert N vectors into the gallery.
- Recognition = cosine nearest-neighbour against the section gallery.
- Adding, removing, or revoking a student is a database write with immediate effect.

## Consequences

**Easier:** Roster mutations are O(1) DB operations. No training infrastructure, no
per-tenant model artifacts, no catastrophic-forgetting class of bug. Consent
revocation is a `DELETE` that actually deletes.

**Harder:** Accuracy is capped by the off-the-shelf model's performance on our
population. We cannot "train our way out" of a demographic accuracy gap — we can only
change models, change capture conditions, or change the UX to absorb the error. This
is exactly what the validation study exists to measure.

**We now owe:** an eval harness that can compare candidate frozen models on our own
data (see [ADR-0007](0007-server-canonical-embedding.md) and `ml-eval/`).

## Alternatives considered

- **Per-institution fine-tuning.** Rejected: retraining on roster change is
  operationally unacceptable, and fine-tuning on 6–8 photos per student overfits.
- **Server-side classifier head.** Rejected: contradicts offline-first
  ([ADR-0003](0003-offline-first-single-device.md)).
