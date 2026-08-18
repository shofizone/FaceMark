# Runbook: Consent revocation & erasure

**Status:** outline — must be completed before the pilot.
**Authorised by:** institution admin. Requested by the student or guardian.
**Derived from:** [ADR-0008](../adr/0008-append-only-audit-log.md), and the tombstone
requirement — a device that was offline during a revocation must still learn to forget.

This is the runbook with a regulator attached. It must work when the teacher's device
was offline at the moment of revocation and stays offline for a week.

## When to run

A student, or their guardian, withdraws consent for biometric processing.

## The rule

**Soft-delete the student. Hard-delete the biometrics.** The student remains enrolled in
their sections and continues to have attendance taken — via the non-biometric fallback,
which must not visually single them out in the roster UI.

## Steps

1. **Record the revocation** on the `consents` row: `revoked_at`, actor, document
   reference. This is the legal artifact; it happens first.
2. **Deactivate templates** — `face_templates.active = false` for every template of that
   student, across every model version.
3. **Write tombstones** to `gallery_mutations` for each deleted template and bump the
   section `gallery_version`. **This step is what makes the deletion reach devices.**
   Without a tombstone, a device that was offline during revocation never learns the
   template is gone, and it keeps matching against it indefinitely. Verify a row exists
   per template before continuing.
4. **Purge enrollment photos** from the encrypted bucket. Record the object keys purged.
   Note that this forecloses re-embedding this student on a future model — correct, and
   the consent text says so.
5. **Hard-delete the template rows** after the tombstones are durable. Order matters:
   tombstone first, then delete.
6. **Push the gallery-version bump** (silent FCM). Devices reconcile on next
   connectivity.
7. **Switch the student to fallback mode** so the teacher's roster offers manual marking
   without displaying a reason.
8. **Notify the requester** that erasure is complete, with the date.

## Verification

- Query `face_templates` for the student: zero rows.
- Query `gallery_mutations`: one delete row per previously-existing template.
- Object storage: enrollment photo keys return 404.
- On a test device: sync, then confirm the student no longer appears in the local
  gallery and does appear in the roster as fallback-only.
- **Offline-device check:** take a device offline *before* running this procedure, bring
  it back after, and confirm it drops the templates. This is the case that silently
  fails, so it is the case the drill must cover.

## What is *not* erased

`audit_logs` rows are never deleted ([ADR-0008](../adr/0008-append-only-audit-log.md)).
The erasure itself is logged. Where a jurisdiction requires the subject reference to be
removed, pseudonymise the identifier — never delete the row. This position is documented
in the DPIA and should be confirmed with whoever owns legal sign-off before the pilot.

Historical `attendance_records` are also retained: they are academic records, not
biometric data, and were created by a human confirmation.

## Audit log entries

Consent revocation, template deactivation, tombstone creation, photo purge (with object
count), template hard-delete, and the authorising actor.
