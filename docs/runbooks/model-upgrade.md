# Runbook: Model upgrade & re-embed

**Status:** outline — must be completed and **rehearsed on staging** before the pilot.
**Authorised by:** super admin + one engineer on the biometric path (two-person rule).
**Derived from:** [ADR-0005](../adr/0005-model-versioning.md).

## When to run

A new embedding model version has passed the `ship` gate in `ml-eval` and is ready to
replace the current one across the fleet.

## Prerequisites

- [ ] `facemark-eval run --profile ship` report attached to the release PR, all gates green
- [ ] Golden-file parity tests green on **both** server ONNX and mobile TFLite
      ([ADR-0007](../adr/0007-server-canonical-embedding.md))
- [ ] Model license verified for commercial use, recorded in the PR
- [ ] Encrypted enrollment photos confirmed present for every active student — **the
      re-embed is impossible without them**, and a student whose photos are missing must
      be identified now, not halfway through the batch job
- [ ] Storage headroom for the dual-gallery window (roughly 2× current template storage)
- [ ] Staging rehearsal completed within the last 90 days

## Steps

1. **Freeze enrollment.** New enrollments during the re-embed land in one version only.
   Expected: admin UI shows the enrollment-frozen banner.
2. **Deploy the new model server-side** and register the new `model_version`. Do not yet
   expose it in gallery deltas. Expected: version present in config, zero templates.
3. **Run the batch re-embed** (BullMQ, overnight). Every active student, new model.
   Expected: `face_templates` count for the new version equals the count for the old
   version. Any shortfall is a stop condition — investigate, do not proceed.
4. **Verify a sample** against `ml-eval` — re-run the harness on the newly written
   templates and confirm the report matches the one attached to the release PR.
5. **Open the dual-gallery window.** Serve both versions from the delta endpoint, keyed
   by `(section_id, model_version)`. Expected: old clients continue to sync the old
   version, unaffected.
6. **Roll out the app** carrying the new bundled model. Staged, per store policy.
7. **Monitor fleet version distribution** until the old version drops below the agreed
   threshold. Clients on neither version refuse to match and route to fallback — this is
   correct behaviour, but watch the fallback-usage metric for a spike.
8. **Cut over.** Stop serving the old version.
9. **Delete old-version templates** after the retention window. Log the deletion.
10. **Unfreeze enrollment.**

## Verification

- Fleet version telemetry shows ≥ 99% of active devices on the new version
- Override rate and mean confidence are within the pre-upgrade band (a re-embed that
  quietly degraded matching shows up here first)
- No increase in fallback-mode usage

## Rollback

Before step 8, rollback is: stop serving the new version, leave the old one in place.
The dual-gallery window exists precisely so that this is cheap.

After step 9, rollback requires re-running the whole re-embed against the old model.
**Do not run step 9 until the new version has been stable for at least two weeks.**

## Audit log entries

Model registration, batch re-embed start/complete (with counts), dual-gallery open and
close, old-template deletion (with counts), and the authorising actors for each.
