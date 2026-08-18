# ADR-0005: Model version pinning and re-embed migration

**Status:** Accepted
**Date:** 2026-08-13
**Deciders:** product architecture

## Context

Embeddings from model A are meaningless when compared against embeddings from model B.
Because matching happens on devices that update on the app-store's schedule
([ADR-0003](0003-offline-first-single-device.md)), a fleet will always contain mixed
model versions during a rollout.

## Decision

1. `face_templates.model_version` is **mandatory and non-null**. So is the client's
   bundled model version.
2. The client **refuses to match** when its bundled model version has no corresponding
   gallery templates. It does not degrade, guess, or compare across versions — it
   routes the whole session to the non-biometric fallback and surfaces an
   "update required" state.
3. Gallery deltas are keyed by `(section_id, model_version)`.
4. **Dual-gallery window.** Upgrading is: retain encrypted enrollment photos → batch
   re-embed every active student with the new model (BullMQ, overnight) → serve both
   versions concurrently → wait for fleet rollout → cut over → delete old-version
   templates.
5. Embedding **dimensionality and dtype are properties of the model version**, carried
   in the sync payload header. Nothing in the wire format or storage layer may assume
   512-d float32.

## Consequences

**Easier:** A mixed fleet is a supported, tested state rather than an incident. Model
upgrades are reversible until the cutover.

**Harder:** Storage roughly doubles during the dual-gallery window. Retaining raw
enrollment photos is what makes re-embedding possible, so photo retention is a
*technical* requirement as well as a consent one — the consent text must say so
explicitly.

**We now owe:** the model-upgrade runbook (`docs/runbooks/model-upgrade.md`), tested
once before the pilot, not first executed in anger.

## Alternatives considered

- **Re-enroll students on model change.** Rejected: unacceptable operational cost and
  it makes model improvement politically impossible.
- **Cross-version compatibility layer.** Rejected: no sound way to map between
  embedding spaces.
