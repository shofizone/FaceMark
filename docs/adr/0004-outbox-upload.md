# ADR-0004: Outbox pattern for attendance upload

**Status:** Accepted
**Date:** 2026-08-13
**Deciders:** product architecture

## Context

Sessions are finalised offline ([ADR-0003](0003-offline-first-single-device.md)). The
records must eventually reach the server exactly once, across app restarts, network
flaps, OS process kills, and user impatience (pull-to-refresh, re-tapping submit).

## Decision

Attendance records are written to a **durable local outbox** (Isar) at session close
and drained by a background sync worker.

- Every record carries a **client-generated UUIDv7**. The server upsert is idempotent
  on that UUID.
- `attendance_records` additionally carries `UNIQUE (session_id, student_id)`, so a
  second device or a regenerated UUID cannot double-record the same student.
  Conflict → server keeps the existing row, returns it, client reconciles.
- Retry: exponential backoff with jitter, capped; the outbox never drops an item
  without either a server ack or an explicit, audited user action.
- Session close is two-phase: **locally final** immediately (teacher may leave), then
  `server_ack_at` set asynchronously. The UI distinguishes the two states.

## Consequences

**Easier:** The teacher's job ends when they tap confirm. Network problems are our
problem, not theirs. Replays and duplicate taps are harmless.

**Harder:** Two sources of truth exist for the duration of the sync window. Outbox age
must be monitored (`outbox_age_p95` is an alerting metric). Conflict resolution needs a
user-visible story, not just a server rule.

**We now owe:** contract tests proving idempotency under (a) duplicate UUID, (b) same
`(session_id, student_id)` with different UUIDs, (c) partial batch failure.

## Alternatives considered

- **Fire-and-forget POST at confirm time.** Rejected: silently loses records offline.
- **Server-generated IDs.** Rejected: impossible to create a record offline.
