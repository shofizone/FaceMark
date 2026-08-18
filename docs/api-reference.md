# API Reference

Base URL: `http://localhost:3001/api/v1`

Versioned by URI (`/api/v1/...`) so a client bundled with an old model is never silently
served a newer contract. Set up in [`getting-started.md`](getting-started.md) §3.

This documents the endpoints the demo actually exposes. It is deliberately small — see
[`DEMO-SCOPE.md`](DEMO-SCOPE.md) for what was cut.

---

## Conventions

**Auth.** Every route requires a `Authorization: Bearer <accessToken>` header unless
marked *public*. The guard is global and **deny-by-default**: a route with no role
annotation requires authentication rather than silently becoming public.

**Validation.** Bodies are validated by `class-validator` with `whitelist` and
`forbidNonWhitelisted`. An unknown property is a `400`, not silently stripped — never
trust a payload because it came from our own client.

**Roles.** `SUPER_ADMIN` (global, no institution), `INSTITUTION_ADMIN`, `TEACHER`.

**Errors.** Standard Nest error envelope:

```json
{ "statusCode": 403, "message": "No live biometric consent for this student", "error": "Forbidden" }
```

| Status | Means |
|---|---|
| `400` | Validation failure, or an unknown property in the body |
| `401` | Missing, malformed, or expired access token |
| `403` | Role not permitted, **or the consent gate refused** |
| `404` | Not found — including "no thresholds for that model version" |
| `409` | Refresh-token reuse detected, or a conflicting write |

**Embedding vectors** cross the wire as **base64-encoded raw bytes**, always with `dim`
and `dtype` alongside. A 512-d `float32` vector is 2048 bytes → ~2732 base64 characters.
Never as a JSON array of numbers.

**Images never cross the wire.** There is no endpoint that accepts a photo. Detection,
alignment, and embedding happen on the client. That is architectural
([ADR-0003](adr/0003-offline-first-single-device.md)), not an optimisation.

---

## Health

### `GET /health` · public

```json
{ "status": "ok", "database": "up" }
```

Returns `200` with `{"status":"degraded","database":"down"}` when Postgres is unreachable
— the process is alive and can say so, which is what a load balancer needs to know.

---

## Auth

### `POST /auth/login` · public

```json
{
  "email": "admin@facemark.test",
  "password": "devpassword123",
  "deviceId": "00000000-0000-4000-8000-000000000020"
}
```

`deviceId` is optional: present for the mobile app, absent for the web panel. When
present, the refresh token is **bound to that device**.

`200` →

```json
{ "accessToken": "eyJ...", "refreshToken": "..." }
```

### `POST /auth/refresh` · public

```json
{ "refreshToken": "..." }
```

Rotating refresh tokens **with reuse detection**. Presenting a token that has already been
exchanged is treated as theft, not as a retry: the whole token family is revoked. A client
that loses a response and retries naively will be logged out — the right trade when the
alternative is an undetected stolen session.

### `POST /auth/logout` · public

```json
{ "refreshToken": "..." }
```

`204`. Revokes the token family.

---

## Consent

### `POST /students/:studentId/consent` · `INSTITUTION_ADMIN`, `SUPER_ADMIN`

No body. Records a `BIOMETRIC` consent grant and audits who did it.

Deliberately a separate, explicit action — not something the seed does or enrollment
implies. [CLAUDE.md](../CLAUDE.md) rule 3 is only real if there is a moment where the
answer is "no".

### `DELETE /students/:studentId/biometrics` · `INSTITUTION_ADMIN`, `SUPER_ADMIN`

Revokes consent and erases every face template for that student.

```json
{ "erased": 6 }
```

Three properties worth knowing:

- **Attendance history survives.** The student's records stay; only the biometrics go.
- **A tombstone is written to `gallery_mutations` first, then the templates are deleted.**
  Order matters: a device that was offline during revocation learns about it from the
  tombstone, and a tombstone written *after* the delete could be lost to a crash in
  between — leaving a device still matching a face it must no longer recognise.
- **One tombstone per section** the student is enrolled in, each bumping that section's
  `galleryVersion`, because galleries are per-section.

Re-enrolling afterwards returns `403` until consent is granted again.

---

## Gallery

### `POST /students/:studentId/templates` · `INSTITUTION_ADMIN`, `SUPER_ADMIN`

```json
{
  "vector": "<base64 raw bytes>",
  "modelVersion": "w600k_mbf",
  "dim": 512,
  "dtype": "float32",
  "qualityScore": 0.87
}
```

| Field | Rule |
|---|---|
| `vector` | base64. Should be L2-normalised before encoding. |
| `dim` | 1–4096. A DB `CHECK` also ties the blob size to `dim` × `dtype` width. |
| `dtype` | `float32` \| `float16` \| `int8` |
| `qualityScore` | optional, 0–1 |

`201` → `{ "id": "...", "createdAt": "2026-08-17T..." }`

**`403` if no live consent record exists.** The check runs *inside* the write transaction,
so it cannot be raced by a revocation landing mid-request. There is no code path that
stores biometric data without a consent check upstream.

A successful insert bumps the section's `galleryVersion`, which is how devices know to
re-sync.

### `GET /sections/:sectionId/gallery?modelVersion=w600k_mbf` · `TEACHER`, `INSTITUTION_ADMIN`, `SUPER_ADMIN`

```json
{
  "sectionId": "00000000-0000-4000-8000-000000000010",
  "galleryVersion": "7",
  "modelVersion": "w600k_mbf",
  "dim": 512,
  "dtype": "float32",
  "modelVersionAvailable": true,
  "students": [
    { "studentId": "...", "name": "Amina Rahman", "alwaysConfirm": false }
  ],
  "templates": [
    { "id": "...", "studentId": "...", "vector": "<base64>", "qualityScore": 0.9 }
  ]
}
```

**`modelVersion` is required, not defaulted.** A default here would become a silent
cross-version match the first time the model is upgraded
([ADR-0005](adr/0005-model-versioning.md)).

When the section has no templates for the requested version, the response is `200` with
`modelVersionAvailable: false`, `dim: null`, `dtype: null`, and an empty `templates`
array. **A client seeing this must refuse to match and fall back to manual entry** — never
degrade to another version's vectors.

`students` is the full roster, so a client can render everyone, including the not-yet-
enrolled. `alwaysConfirm: true` marks a student flagged by lookalike detection: their
matches always go to the teacher regardless of score. (The flag is wired and tested; the
job that populates it is not built yet.)

Scoped to one section, never institution-wide
([ADR-0006](adr/0006-section-scoped-galleries.md)) — a 40-student comparison set instead
of a 4,000-student one is the difference between a usable false-accept rate and an
unusable one.

---

## Sessions

### `POST /sessions` · `TEACHER`, `INSTITUTION_ADMIN`, `SUPER_ADMIN`

Open a session. Snapshots the roster.

```json
{
  "sectionId": "...",
  "deviceId": "...",
  "captureMode": "GROUP",
  "clock": {
    "deviceMonotonicMs": 1699234,
    "serverOffsetMs": -420,
    "offsetAgeMs": 15000
  }
}
```

`201` →

```json
{ "id": "...", "rosterSnapshot": [ { "studentId": "...", "name": "..." } ], "clockSuspect": false }
```

**The clock triple exists because a device clock is not evidence.** Wall-clock time can be
changed by the user; a monotonic reading plus a server offset plus *how old that offset
is* lets the server judge whether a timestamp is trustworthy. `clockSuspect: true` means
it isn't, and the session is flagged rather than rejected.

**The roster is snapshotted at open**, so a mid-class enrollment change cannot retroactively
alter who was expected in this session.

### `POST /sessions/:sessionId/confirm` · `TEACHER`, `INSTITUTION_ADMIN`, `SUPER_ADMIN`

**The only endpoint in the system that creates attendance records.**

```json
{
  "resolved": [
    {
      "recordId": "<client-generated uuid, idempotency key>",
      "studentId": "...",
      "status": "PRESENT",
      "decisionSource": "AUTO_MATCH",
      "confidence": 0.71
    }
  ]
}
```

| Field | Notes |
|---|---|
| `status` | `PRESENT` \| `ABSENT` \| `LATE` \| `EXCUSED` |
| `decisionSource` | `AUTO_MATCH` \| `TEACHER_OVERRIDE` \| `TEACHER_CONFIRMED_ABSENT` \| `FALLBACK_MANUAL` \| `FALLBACK_QR` |
| `confidence` | −1 to 1 cosine. **Required when `decisionSource` is `AUTO_MATCH`, and must be `null` for every other source** — enforced by a DB `CHECK`, not just by the service. An automatic match with no score is unauditable; a "confidence" on a human decision is a fiction. |
| `recordId` | Client-generated, so a retried upload is idempotent rather than a duplicate ([ADR-0004](adr/0004-outbox-upload.md)). |

`201` → `{ "sessionId": "...", "present": 1, "absent": 9 }`

Two rules are enforced here rather than trusted to the client:

**Absences are derived, never sent.** The pipeline produces matched / uncertain / unknown
— it never produces an absence. Every student on the roster snapshot who is not in
`resolved` is written as `ABSENT` with `TEACHER_CONFIRMED_ABSENT`, in the same transaction
([ADR-0009](adr/0009-absence-is-derived-at-session-close.md)). A session with *no* records
is therefore a **failed** session, not a class where everyone was absent — and those two
things being distinguishable is the entire point.

**`attendance_records` is `UNIQUE (session_id, student_id)`.** One record per student per
session, guaranteed by the database.

There is deliberately **no route that writes an attendance record from a match result
alone.** [CLAUDE.md](../CLAUDE.md) rule 4.

### `GET /sessions/:sessionId` · `TEACHER`, `INSTITUTION_ADMIN`, `SUPER_ADMIN`

The session with its records and each record's student.

---

## Config

### `GET /config/thresholds/:modelVersion`

```json
{
  "modelVersion": "w600k_mbf",
  "tAccept": 0.45,
  "tReject": 0.25,
  "sinkScore": 0.25,
  "provisional": true,
  "source": "hand-picked for the demo; no eval-harness report backs these numbers"
}
```

| Field | Meaning |
|---|---|
| `tAccept` | ≥ this cosine → auto-matched |
| `tReject` | < this → not recognised |
| between the two | **uncertain — goes to the teacher** ([ADR-0002](adr/0002-dual-threshold-decisions.md)) |
| `sinkScore` | The unknown sink's cost in the Hungarian assignment. A face whose best match scores below this is assigned to "nobody" rather than the nearest student ([ADR-0010](adr/0010-unknown-sink-in-assignment.md)). |
| `provisional` | `true` when no eval-harness report backs these numbers. **Surface this in the UI.** |
| `source` | Provenance — which report, or an admission that there isn't one. |

Served from `packages/model-config/thresholds.json`, keyed by model version. Thresholds
never live as constants in client code and are never hand-tuned there
([CLAUDE.md](../CLAUDE.md) rule 7).

**`404` for an unknown model version is deliberate.** Falling back to some other version's
numbers would be a cross-version threshold — the same class of error as a cross-version
match, and harder to notice.

---

## What isn't here

| Missing | Where it went |
|---|---|
| Gallery *delta* endpoint | Full gallery only. Deltas are a sync concern, cut with sync. |
| CRUD for institutions / users / students / sections | Use the seed and Prisma Studio. |
| Reports, CSV/PDF export, audit-log viewer | The audit log still *records*; there is no screen for reading it. |
| BullMQ workers | Embedding runs inline. No queue depth to manage with 10 students. |
| Anti-spoof, liveness | Not built. |

Swagger is a dependency (`@nestjs/swagger`) but no OpenAPI document is published yet; this
file is the contract.
