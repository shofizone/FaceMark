# ADR-0010: Unknown sink in the group-mode assignment

**Status:** Accepted
**Date:** 2026-08-13
**Deciders:** product architecture

## Context

Group mode solves a one-to-one assignment (Hungarian) between detected faces and
enrolled students. A naive formulation assumes every detected face belongs to someone
in the gallery. A real classroom photo contains the teacher, a visitor, a student from
the next section who wandered in, a face on a poster, and a person visible through a
doorway.

A plain Hungarian solve on an N×M cost matrix will assign every one of those to
*somebody* — it minimises total cost and has no way to decline. The result is a
confident false positive on a student who was not in the room, which is the single
worst error this system can make.

## Decision

The assignment problem is formulated with an explicit **unknown sink**.

- Augment the cost matrix with a dummy "unknown" column per detected face, at a fixed
  cost derived from `T_reject`. Any face whose best genuine cost exceeds the sink cost
  is assigned to unknown rather than to a student.
- Symmetrically, students may be left unassigned at no penalty — a student not
  appearing in any shot is simply not matched (and becomes absent per
  [ADR-0009](0009-absence-is-derived-at-session-close.md)).
- The assignment is solved **jointly across all 2–4 shots**, after face tracks are
  deduplicated, so a student matched in shot 1 cannot be re-matched to a different
  person in shot 3. Deduplication is by embedding similarity plus capture-time
  proximity, not by bounding-box IoU (the camera moves between shots).
- Faces assigned to the sink surface in the triage UI as "not recognised" with the
  crop shown, so the teacher can manually attribute or dismiss them. They are never
  silently dropped.
- Any face whose post-assignment score lands in the uncertain band
  ([ADR-0002](0002-dual-threshold-decisions.md)) goes to review even though the
  assignment succeeded. Assignment optimality does not override the threshold policy.

## Consequences

**Easier:** Non-enrolled people in the frame are handled correctly by construction
rather than by a post-hoc filter. The teacher sees exactly what the system could not
place.

**Harder:** The sink cost is a third tunable parameter. It must be derived from
`T_reject` by a documented formula and validated by the eval harness on group-shot
data that deliberately includes non-enrolled faces — the validation dataset must
therefore include them, which is a requirement on the collection protocol.

**We now owe:** property tests on the assignment (no student assigned twice; a face
with all-below-`T_reject` scores always lands in the sink; adding a non-enrolled face
never changes the assignment of the other faces).

## Alternatives considered

- **Greedy argmax per face with a threshold.** Rejected: two faces can claim the same
  student, and joint assignment is what defends against lookalikes in the first place.
- **Post-filter the Hungarian result by threshold.** Rejected: the solver has already
  distorted the other assignments to accommodate the face it should have declined.
