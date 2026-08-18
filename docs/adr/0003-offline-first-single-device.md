# ADR-0003: Offline-first matching on a single trusted device

**Status:** Accepted
**Date:** 2026-08-13
**Deciders:** product architecture

## Context

Classrooms in the target deployment have unreliable connectivity. An attendance
system that fails when the network does will not be used. Separately, shipping face
crops to a server multiplies the biometric attack surface and the regulatory burden.

## Decision

All detection, embedding, and matching run **on the teacher's device**. The network
is used for exactly two things: gallery sync down, and attendance records up (via the
outbox, [ADR-0004](0004-outbox-upload.md)).

Raw enrollment photos live server-side only and never reach a teacher device. The
device holds only embeddings, for the teacher's own sections
([ADR-0006](0006-section-scoped-galleries.md)), encrypted at rest.

A session can be opened, captured, resolved, and locally closed with no connectivity.

## Consequences

**Easier:** Works in the actual room. Biometric data in flight is minimised. Latency
is bounded by silicon, not by the uplink.

**Harder:** We inherit every distributed-systems problem: clock skew, stale galleries,
duplicate submission, conflict resolution. Device compute becomes a product
constraint — the latency budgets in [`metrics-definitions.md`](../metrics-definitions.md)
§7 are load-bearing, not aspirational. Model upgrades become a fleet-rollout problem
([ADR-0005](0005-model-versioning.md)).

**We now owe:**
- Server-time offset captured at every successful sync; session timestamps recorded as
  `(device_monotonic, last_known_server_offset, offset_age)` so skew is measurable
  rather than assumed.
- A visible stale-gallery badge and a documented stale-session policy.

## Alternatives considered

- **Server-side matching.** Rejected for v1: network dependency in the room, and a
  central store of live face crops. Revisit in v2.0 for analytics only.
- **Hybrid (device-first, server-fallback).** Rejected: two matching implementations
  means two accuracy profiles and twice the eval surface.
