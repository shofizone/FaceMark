# ADR-0002: Dual thresholds with an explicit uncertain band

**Status:** Accepted
**Date:** 2026-08-13
**Deciders:** product architecture

## Context

Any similarity-threshold system has a gray zone where genuine and impostor score
distributions overlap. A single threshold forces every gray-zone face into a
confident-looking binary answer, which is how biometric systems produce silent,
confident errors — the worst failure mode for an attendance record that affects a
student's academic standing.

## Decision

Two thresholds per model version, recommended by the eval harness and stored in
server config (never hand-edited in client code):

| Score | State | Behaviour |
|---|---|---|
| `>= T_accept` | **matched** | Pre-filled as present, confidence shown |
| `T_reject <= s < T_accept` | **uncertain** | Forced to teacher review; cannot be bulk-confirmed |
| `< T_reject` | **unknown** | Not attributed to anyone |

`T_accept` is calibrated at FAR ≤ 0.1% on the section-scoped impostor distribution
(see [ADR-0006](0006-section-scoped-galleries.md) and the FAR definition in
`docs/metrics-definitions.md`).

Students carrying a `lookalike_flags` row with policy `always_confirm` are routed to
**uncertain** regardless of score.

## Consequences

**Easier:** The gray zone becomes a UX problem (a tap) instead of a correctness
problem (a wrong record). Teacher trust survives model imperfection because the
system never pretends to be sure when it isn't.

**Harder:** Two numbers to tune and to defend. An uncertain band that is too wide
destroys the < 60 s session target; too narrow and it stops protecting anything.
`uncertain_rate` is therefore a tracked product metric, not just a debug stat.

**We now owe:** threshold values delivered as versioned server config keyed by
`model_version`, and an `uncertain_rate` panel on the monitoring dashboard.

## Alternatives considered

- **Single threshold.** Rejected: converts overlap into silent misattribution.
- **Always require confirmation for every face.** Rejected: destroys the core value
  proposition (< 60 s for 40 students).
