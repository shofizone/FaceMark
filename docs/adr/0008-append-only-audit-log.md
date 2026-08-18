# ADR-0008: Append-only audit log enforced at the database level

**Status:** Accepted
**Date:** 2026-08-13
**Deciders:** product architecture

## Context

The audit log is the artifact that makes every integrity claim in this system
checkable: that a teacher did not mark absentees present, that a consent revocation was
honoured, that an admin did not quietly edit history. An audit log that the application
can rewrite proves nothing, and "we don't do that" is not a control.

## Decision

`audit_logs` is append-only, enforced by **database permissions**, not convention.

- The application role is granted `INSERT` and `SELECT` on `audit_logs`. It is granted
  **no** `UPDATE` or `DELETE`. A `BEFORE UPDATE OR DELETE` trigger raises as a second
  layer, so the intent survives a careless future migration.
- Migrations that alter these grants require two reviewers (per the auth/biometric/
  audit rule in the engineering standards).
- Every entry: `actor_id`, `action`, `entity`, `entity_id`, `before_jsonb`,
  `after_jsonb`, `device_id`, `created_at`, `request_id`.
- Covered events: enrollments, template changes, consent grant/revoke, attendance
  overrides, report exports, admin role changes, device registration/revocation,
  erasures.
- Writes are in the **same transaction** as the change they describe. An audited action
  that fails to log fails entirely.
- Retention is longer than the attendance records it describes. Erasure of biometric
  data records the *erasure event*; it does not erase the log.

## Consequences

**Easier:** "Show me every override in section X this month and who made it" is one
query against trustworthy data. Insider misuse leaves marks.

**Harder:** The table only grows — needs a partitioning strategy by month before it
becomes a problem. Genuine mistakes (an admin typo) cannot be scrubbed, only corrected
by a compensating entry. GDPR erasure requests interact with this: pseudonymise the
subject reference, never delete the row; document that position in the DPIA.

**We now owe:** a migration test asserting the app role genuinely cannot UPDATE or
DELETE, run in CI against Testcontainers Postgres. Untested permissions are assumed
permissions.

## Alternatives considered

- **Application-enforced immutability.** Rejected: the application is the thing being
  audited.
- **External append-only store (S3 object lock).** Deferred: real strength, but adds an
  operational dependency; revisit if an enterprise customer requires it.
