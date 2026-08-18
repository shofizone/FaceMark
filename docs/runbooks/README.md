# Runbooks

Written **before** they are needed, tested **before** they are needed. A runbook first
executed during an incident is not a runbook; it is improvisation with an audience.

| Runbook | Status | Derived from |
|---|---|---|
| [Model upgrade & re-embed](model-upgrade.md) | 🟡 outline | [ADR-0005](../adr/0005-model-versioning.md) |
| [Consent revocation & erasure](consent-revocation.md) | 🟡 outline | [ADR-0008](../adr/0008-append-only-audit-log.md), and the tombstone requirement |
| Lost / stolen device revoke | 🔴 not written | A trusted device that leaves the building holds a gallery |
| Database restore drill | 🔴 not written | A backup nobody has restored is a hypothesis |
| Threshold re-tune | 🔴 not written | [ADR-0002](../adr/0002-dual-threshold-decisions.md), [`ml-eval`](../../ml-eval/) |
| Incident response — suspected data exposure | 🔴 not written | Biometric exposure is not a password reset |

The two written ones are outlines, not tested procedures. Treat them as a starting point.

Anything marked *not written* is genuinely missing, and each is a self-contained
contribution: the operational knowledge is in the ADRs and the schema, it just has not
been turned into numbered steps yet.

## Format

Each runbook states, in this order: **when to run it**, **who can authorise it**,
**prerequisites**, **numbered steps with expected output at each one**, **how to verify
it worked**, **how to roll back**, and **what to record in the audit log**.

Steps that cannot be verified are not steps. If a step's expected output is "it should
be fine", it needs rewriting.
