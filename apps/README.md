# Applications

| App | Stack | Responsibility |
|---|---|---|
| [`api/`](api/) | NestJS 10, Prisma, PostgreSQL 16 | Auth, consent gate, template storage, section galleries, sessions, append-only audit log |
| [`admin/`](admin/) | Next.js 15 App Router, Tailwind v4 | Enrollment with live quality gates, consent capture, and the browser recognition pipeline |
| [`mobile/`](mobile/) | Flutter 3.44, ONNX Runtime | Teacher app: capture, on-device match, roster confirm |

`api/` and `admin/` join the pnpm workspace. `mobile/` does not — Flutter has its own
toolchain and its own CI job.

Setup for all three: [`../docs/getting-started.md`](../docs/getting-started.md).
What is and isn't built: [`../docs/status.md`](../docs/status.md).

## The client does the recognition, not the server

Detection, alignment, and embedding all run **client-side** — in the browser tab and on
the phone, using the same model file. Only embeddings and decisions cross the network. No
endpoint accepts a photo.

That is architectural, not an optimisation
([ADR-0003](../docs/adr/0003-offline-first-single-device.md)): a classroom has bad wifi, and
a face photograph that never leaves the device is a face photograph that cannot leak from
a server you forgot to patch.

The consequence is that `admin/` and `mobile/` are two implementations of the same
pipeline, and keeping them numerically identical is a standing obligation rather than a
one-off — which is what [`packages/model-config/`](../packages/model-config/) and the
parity fixtures exist to enforce
([ADR-0007](../docs/adr/0007-server-canonical-embedding.md)).

## Constraints that cost more to retrofit than to build in

These are already in the schema and the services. Removing one is a design change, not a
cleanup:

- **`gallery_mutations` tombstones.** Without them, consent revocation silently fails to
  reach a device that was offline when it happened. Written *before* the templates are
  deleted, because the reverse order loses the tombstone to a crash in between.
- **`attendance_records UNIQUE (session_id, student_id)`**, in addition to client-UUID
  idempotency ([ADR-0004](../docs/adr/0004-outbox-upload.md)).
- **`audit_logs` append-only, enforced by DB grants** plus a trigger, with a test proving
  the application role cannot `UPDATE` or `DELETE`
  ([ADR-0008](../docs/adr/0008-append-only-audit-log.md)).
- **Embedding `dim` and `dtype` travel in the gallery payload**, never assumed
  ([ADR-0005](../docs/adr/0005-model-versioning.md)).
- **Preprocessing constants come from `packages/model-config/`**, read at runtime and
  never transcribed into either client.
- **Thresholds come from the API, keyed by model version.** Never a constant in TypeScript
  or Dart ([ADR-0002](../docs/adr/0002-dual-threshold-decisions.md)).
