# ADR-0009: Absence is derived at session close, never inferred later

**Status:** Accepted
**Date:** 2026-08-13
**Deciders:** product architecture

## Context

The recognition pipeline produces exactly three things: matched faces, uncertain faces,
and unknown faces. **It never produces an absence.** Yet "absent" is the most
consequential record the system writes — it is the one that affects a student's
standing and the one that will be disputed.

The v1.0 plan did not say where absence records come from. Left unspecified, this
becomes an implicit rule ("no row means absent") which is indistinguishable from
"the sync failed" or "the teacher never opened the session" — and therefore
indefensible when challenged.

## Decision

**Absence is an explicit, teacher-confirmed record written at session close.**

At the moment the teacher confirms, the client materialises **one row per enrolled
student** in the section:

- students resolved present/late → `status` with `decision_source` and `confidence`
- every remaining enrolled student → `status = absent`,
  `decision_source = teacher_confirmed_absent`, `confidence = NULL`

Consequences of this rule:

- A session with no `attendance_records` rows is a **failed session**, not a class
  where everyone was absent. The two are now distinguishable.
- Sessions are never auto-closed by the server. An abandoned session stays `open` and
  is surfaced to the admin as an exception, with no attendance effect.
- Roster changes between session open and close are resolved against the **enrollment
  snapshot taken at session open**, recorded on `class_sessions.roster_snapshot`.
  A student who drops mid-session does not silently vanish from the record.
- Records for students in `uncertain` state that the teacher never resolved block
  session close. There is no "confirm and figure it out later".

## Consequences

**Easier:** Every absence has a named human and a timestamp behind it. Disputes are
answerable. Reporting is a straight aggregation with no "missing means absent"
assumption baked into every query.

**Harder:** Row count per session goes from "students present" to "students enrolled" —
negligible at this scale. The confirm screen must show the absent list before
submission, so the teacher is actually confirming it rather than rubber-stamping.

**We now owe:** a CHECK constraint (`decision_source = 'auto_match'` ⇒
`confidence IS NOT NULL`; `status = 'absent'` ⇒ `confidence IS NULL`) and a UI that
displays the derived absent list as a review step, not a footnote.

## Alternatives considered

- **Absence by omission (no row = absent).** Rejected: conflates a legal claim about a
  student with a sync failure.
- **Server derives absences at slot end.** Rejected: the server does not know whether
  the class happened, and it removes the human from the most consequential decision.
