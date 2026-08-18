# ADR-0006: Section-scoped galleries

**Status:** Accepted
**Date:** 2026-08-13
**Deciders:** product architecture

## Context

False accept rate is a function of gallery size. Matching a face against 40 enrolled
students is a fundamentally easier and safer problem than matching it against 8,000.
Separately, a teacher has no legitimate need for the biometric templates of students
they do not teach.

## Decision

Matching is always scoped to **one section's gallery**. Never institution-wide.

A device holds templates only for sections the authenticated teacher is currently
assigned to. Section reassignment triggers a gallery diff on next sync, including
deletion of the templates for sections they no longer teach.

Thresholds are calibrated against the **section-scoped impostor distribution**, and
`ml-eval` reports FAR under that same scoping (see `docs/metrics-definitions.md`).

## Consequences

**Easier:** The impostor distribution stays tight, so `T_accept` can sit lower for the
same FAR — directly improving true accept rate. Data minimisation falls out for free
and is defensible in the DPIA. A stolen device exposes ~200 templates, not ~8,000.

**Harder:** A student appearing in the wrong room is "unknown", by design. Cross-listed
students must be enrolled in every section they attend. Sync payloads are per-section,
so a teacher with 6 sections syncs 6 galleries (~3 MB total — acceptable).

**We now owe:** an eval-harness mode that samples impostors *within* section, not
globally; a global-scoped FAR number reported alongside it as a reference point only.

## Alternatives considered

- **Institution-wide gallery.** Rejected: worse FAR, worse privacy, no upside.
- **Course-scoped (all sections of a course).** Rejected: larger gallery for no
  operational benefit; sections are the unit of scheduling anyway.
