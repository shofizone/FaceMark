# ADR-0007: Server-canonical embedding with enforced mobile parity

**Status:** Accepted
**Date:** 2026-08-13
**Deciders:** product architecture

## Context

Enrollment templates are produced on the server (ONNX Runtime, Node). Query embeddings
are produced on the device (TFLite, Dart). If the two pipelines differ by even a
resize filter, a colour-channel order, or a normalisation constant, cosine similarity
degrades silently — and it degrades in a way that looks exactly like "the model isn't
accurate enough", sending the team hunting in the wrong place for weeks.

## Decision

The **server pipeline is canonical**. The mobile pipeline must reproduce it.

Parity is enforced by **golden-file tests** that run in CI on every commit touching ML
code, on both platforms:

- Fixed input images (checked in, consented, non-student faces) → expected 
  embeddings (checked in as JSON).
- Assertion: cosine similarity ≥ 0.999 **and** max absolute element difference
  ≤ 1e-4 against the golden vector.
- The alignment step (5-point landmark warp) has its own golden test on the 112×112
  crop, because that is where the two stacks most often diverge.

Preprocessing constants (crop size, reference landmarks, mean/std, channel order,
interpolation) live in **one JSON file** consumed by both server and mobile, versioned
with the model.

## Consequences

**Easier:** Parity bugs surface in CI, in minutes, as a specific numeric failure —
rather than as a vague accuracy complaint from the pilot.

**Harder:** Two implementations of the same math must be kept in lockstep forever. A
model swap means regenerating goldens on both platforms as part of the same PR.

**We now owe:** `packages/model-config/` holding the preprocessing JSON + goldens, and
CI jobs on both stacks. This is a requirement before the pipeline is trusted with
anything, not a nice-to-have.

## Alternatives considered

- **Embed on device at enrollment too.** Rejected: enrollment happens on the admin web
  panel, and it would make re-embedding for model upgrades impossible
  ([ADR-0005](0005-model-versioning.md)).
- **Trust that both stacks "use the same model file".** Rejected: this is the single
  most common silent failure in on-device face pipelines.
