# Architecture Decision Records

One file per significant decision. Immutable once `Accepted` — to change a decision,
write a new ADR that supersedes the old one and update the old one's status.

| ADR | Title | Status |
|---|---|---|
| [0001](0001-closed-set-matching.md) | Closed-set matching, no model training | Accepted |
| [0002](0002-dual-threshold-decisions.md) | Dual thresholds with an uncertain band | Accepted |
| [0003](0003-offline-first-single-device.md) | Offline-first, single trusted device | Accepted |
| [0004](0004-outbox-upload.md) | Outbox pattern for attendance upload | Accepted |
| [0005](0005-model-versioning.md) | Model version pinning and re-embed migration | Accepted |
| [0006](0006-section-scoped-galleries.md) | Section-scoped galleries | Accepted |
| [0007](0007-server-canonical-embedding.md) | Server-canonical embedding with parity tests | Accepted |
| [0008](0008-append-only-audit-log.md) | Append-only audit log enforced at DB level | Accepted |
| [0009](0009-absence-is-derived-at-session-close.md) | Absence is derived at session close | Accepted |
| [0010](0010-unknown-sink-in-assignment.md) | Unknown sink in the group-mode assignment | Accepted |

## Template

```markdown
# ADR-NNNN: Title

**Status:** Proposed | Accepted | Superseded by ADR-XXXX
**Date:** YYYY-MM-DD
**Deciders:** names

## Context
What forces are at play? What did we know at the time?

## Decision
What we are doing, stated in the active voice.

## Consequences
What becomes easier, what becomes harder, what we now owe.

## Alternatives considered
What we rejected and why.
```
