# Getting Started

How to run FaceMark locally: the API, the browser demo, the Flutter teacher app, and the
evaluation harness. Each part runs independently — you do not need all four.

**Before you start:** use your own face, or an adult who has explicitly agreed. Not a
student's. See [whose face you may use](status.md#whose-face-you-may-use).

---

## 1. Prerequisites

| Tool | Version | Needed for | Check |
|---|---|---|---|
| Node.js | ≥ 22 | api, admin | `node -v` |
| pnpm | ≥ 11 | api, admin | `pnpm -v` — install with `corepack enable` |
| Docker | any recent | Postgres + Redis | `docker ps` |
| Python | ≥ 3.11 | ml-eval | `python3 --version` |
| Flutter | 3.44.x stable | mobile | `flutter --version` |

A browser demo needs Node, pnpm, and Docker. Nothing else.

Chrome or Edge is recommended for the browser demo. `getUserMedia` requires a secure
context, which `localhost` satisfies — but if you serve the admin panel from a LAN IP
instead, the camera will silently fail without HTTPS.

---

## 2. Install and start the infrastructure

```bash
git clone https://github.com/shofizone/facemark.git
cd facemark
pnpm install
docker compose up -d
```

`pnpm install` covers `apps/api`, `apps/admin`, and `packages/*`. It deliberately does
**not** cover `apps/mobile` or `ml-eval` — different toolchains, separate CI jobs.

`docker compose up -d` starts:

| Service | Host port | Why not the default port |
|---|---|---|
| Postgres 16 | `5433` | so a Postgres you already run on `5432` is untouched |
| Redis 7 | `6380` | same reasoning for `6379` |

Confirm both are healthy before continuing:

```bash
docker compose ps        # both should read (healthy)
```

Nothing uses Redis yet: BullMQ is not installed and embedding runs inline, because there
is no queue depth to manage with ten students. It is in `docker-compose.yml` so that
adding the queue later is a code change and not an infrastructure change.

---

## 3. The API

### Configure

```bash
cp apps/api/.env.example apps/api/.env
```

The defaults work against `docker-compose` as-is. What each variable does:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | The **migration** connection — schema owner. Runs `prisma migrate`. |
| `APP_DATABASE_URL` | The **application** connection, as role `facemark_app`. Least-privileged: it holds `INSERT`+`SELECT` on `audit_logs` and no `UPDATE`/`DELETE` ([ADR-0008](adr/0008-append-only-audit-log.md)). Created by the migration. |
| `REDIS_URL` | Reserved for the queue. Nothing reads it yet. |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | Token signing. Generate real ones with `openssl rand -base64 48`. The committed values say `dev-only` for a reason. |
| `JWT_ACCESS_TTL` / `JWT_REFRESH_TTL` | `15m` / `30d`. |
| `PORT` | `3001`. |
| `CORS_ORIGINS` | Comma-separated allow-list. Defaults to `http://localhost:3000`. Add your LAN origin here if you run the Flutter app against this API. |

**Two connection strings is not a mistake.** The whole point of the append-only audit log
is that the application role cannot rewrite history. Migrations need privileges the
application must never hold, so they use different roles.

### Migrate and seed

```bash
pnpm --filter @facemark/api prisma:deploy   # apply migrations; creates the facemark_app role
pnpm --filter @facemark/api db:seed         # demo institution, users, section, 10 students
```

The seed prints the credentials and the IDs you need. It creates:

| | |
|---|---|
| Institution | Demo Institute |
| Users | `super@facemark.test`, `admin@facemark.test`, `teacher@facemark.test` |
| Password | `devpassword123` |
| Section | `CSE-301` Operating Systems, 10 enrolled students |
| Consent records | **none — deliberately** |
| Face templates | **none** |

No consent is seeded because [CLAUDE.md](../CLAUDE.md) rule 3 is only real if there is a
moment where the answer is "no". Try to enroll before granting consent and the API
returns `403`. That refusal is a feature; go and see it.

The seed refuses to run when `NODE_ENV=production`.

### Run

```bash
pnpm --filter @facemark/api dev      # watch mode
```

```bash
curl -s http://localhost:3001/api/v1/health
# {"status":"ok","database":"up"}
```

`"database":"down"` means the API is up but Postgres is not reachable — check
`docker compose ps` and that `DATABASE_URL` points at port **5433**.

Endpoints are documented in [`api-reference.md`](api-reference.md).

---

## 4. The browser demo

### Fetch the runtime assets

```bash
pnpm --filter @facemark/admin fetch:model
```

This downloads ~17 MB into `apps/admin/public/`, none of it committed:

| Asset | Size | Source |
|---|---|---|
| `models/w600k_mbf.onnx` | 13.6 MB | InsightFace `buffalo_s` — **non-commercial licence** |
| `models/face_landmarker.task` | 3.8 MB | Google MediaPipe |
| `ort/` | — | copied out of `node_modules/onnxruntime-web` |
| `mediapipe/wasm/` | — | copied out of `node_modules/@mediapipe/tasks-vision` |

The WASM is **copied from `node_modules`, not downloaded from a CDN**. An earlier version
pinned CDN URLs that drifted out of step with the installed JS glue (ORT 1.20.1 assets
against 1.27.0 code), and the mismatch presented as the Capture button hanging forever
with no error in the console. Copying makes the version correct by construction.

The download resumes and retries; re-running it is cheap and skips anything already
complete. If it fails behind a proxy, the error message prints the URL to fetch by hand.

### Configure and run

```bash
cp apps/admin/.env.example apps/admin/.env.local
pnpm --filter @facemark/admin dev     # → http://localhost:3000
```

`.env.local` needs the section and device IDs printed by the seed. The committed example
already matches the seeded values, so it works unchanged unless you edited the seed.

| Variable | Meaning |
|---|---|
| `NEXT_PUBLIC_API_URL` | `http://localhost:3001/api/v1` |
| `NEXT_PUBLIC_SECTION_ID` | Which section to enroll into and take attendance for |
| `NEXT_PUBLIC_DEVICE_ID` | The registered device the session binds to |

### Walk the loop

1. **<http://localhost:3000/selftest>** — run this first. No login, no database. It
   loads the model, opens the camera, detects, aligns, embeds, and compares an embedding
   against itself. If this page is green the pipeline works and any later failure is the
   API. If it is red, stop here; nothing downstream can work.

2. **`/enroll`** — sign in as `admin@facemark.test` / `devpassword123`. Pick a student,
   **grant consent**, then capture 6 shots of your own face — the button counts them for
   you. Vary your expression and angle slightly between shots. Captures that are too small, too blurry, too far off-axis, or have a
   closed eye are rejected *at capture time with a reason*, while you are still sitting
   there — rejecting them later, in a batch report, is useless.

3. **`/attendance`** — photograph yourself. Ideally get someone unenrolled into frame.
   The roster drafts itself into three groups:

   | Row | Meaning |
   |---|---|
   | 🟢 matched | cosine ≥ `T_accept` |
   | 🟡 uncertain | between `T_reject` and `T_accept` — **the interesting case** |
   | ⚪ not recognised | below `T_reject`, or assigned to the unknown sink |

   Fix anything wrong, then confirm. Only on confirm are attendance records written:
   resolved students become `PRESENT`, and everyone left on the roster becomes `ABSENT`
   with source `TEACHER_CONFIRMED_ABSENT` ([ADR-0009](adr/0009-absence-is-derived-at-session-close.md)).

Things worth deliberately trying, because they are the design and not the decoration:

- Enroll before granting consent → `403`.
- Walk an unenrolled person into frame → *not recognised*, never marked present.
- Revoke biometrics, then try to re-enroll → `403`. Consent was revoked too.
- Request a gallery for a model version that has no templates →
  `modelVersionAvailable: false`, and the client refuses to match rather than degrading
  ([ADR-0005](adr/0005-model-versioning.md)).

### Verify the pipeline headlessly

```bash
# with `next dev` already running on :3000
node apps/admin/scripts/verify-pipeline.mjs
node apps/admin/scripts/verify-pipeline.mjs --headed              # watch it
node apps/admin/scripts/verify-pipeline.mjs --face path/to/face.jpg
```

Real Chromium, real WASM, real weights, a synthetic camera. This exists because the
pipeline was once declared verified on the strength of a passing typecheck and green unit
tests, and the actual detect → align → embed path had never run in a browser. It didn't
work.

---

## 5. The Flutter teacher app

The mobile app needs the browser assets first — it copies the model out of
`apps/admin/public/models/`, so **run `fetch:model` before this**.

```bash
cd apps/mobile
flutter pub get
dart run tool/fetch_assets.dart     # copies model + preprocessing.json + thresholds.json
flutter test                        # 45 tests, no device needed
```

`fetch_assets.dart` copies rather than duplicates `preprocessing.json`, because one
definition read by web, mobile, and server is the entire point of
[ADR-0007](adr/0007-server-canonical-embedding.md). A second copy is a second thing to
keep in step forever.

### Run on a physical device

A simulator will not do: ML Kit ships no arm64 simulator slice, so detection needs real
hardware.

```bash
flutter devices
flutter run -d <device-id> \
  --dart-define=API_URL=http://192.168.1.5:3001/api/v1
```

**Use your machine's LAN IP, not `localhost`.** On a phone, `localhost` is the phone. That
is the single most common first failure, and the app's error message says so.

Find your IP with `ipconfig getifaddr en0` (macOS) or `hostname -I` (Linux), and add that
origin to `CORS_ORIGINS` in `apps/api/.env`.

Other `--dart-define` values, all with working defaults: `SECTION_ID`, `DEVICE_ID`,
`EMAIL`, `PASSWORD`.

The app has a self-test page mirroring the browser one — use it to confirm on-device
inference works before blaming the network.

---

## 6. The evaluation harness

Deliberately outside the JS workspace: its own toolchain, its own CI job, and it outlives
any individual application. It is the gate every model and threshold change must pass.

```bash
cd ml-eval
make setup      # .venv + editable install with dev extras
make test       # 58 tests
make check      # ruff + mypy --strict + pytest
make demo       # synthetic dataset → full harness → reports/synthetic.md
```

`make demo` generates 50 synthetic students, runs the whole pipeline, and writes a report.
It proves the harness works before any real data exists, and it **never touches a real
face**. The synthetic run intentionally fails some gates — CI asserts that it *runs*, not
that it passes.

```bash
.venv/bin/facemark-eval synth --out data/synthetic --students 50 --seed 7
.venv/bin/facemark-eval run --dataset data/synthetic --out reports/synthetic.md --profile phase0
```

`ml-eval/data/` and `ml-eval/reports/` are gitignored, and CI fails the build if anything
other than `README.md`/`.gitkeep` is ever committed under `data/`. Read
[`metrics-definitions.md`](metrics-definitions.md) before interpreting any number the
harness prints — particularly §4 and §6, which define the gates.

---

## 7. Everything at once

```bash
pnpm dev                                  # api + admin via turbo
pnpm lint && pnpm typecheck && pnpm test  # whole JS workspace
pnpm build
```

`pnpm test` for `apps/api` requires a running Postgres — the audit-log grant assertions
can only be true against a real database, so they are not mocked.

---

## Troubleshooting

**`/selftest` hangs at "loading model"**
Assets are missing or mismatched. Re-run `pnpm --filter @facemark/admin fetch:model` and
hard-reload. Check `apps/admin/public/models/w600k_mbf.onnx` is 13,616,099 bytes — a
truncated download fails exactly this way.

**Camera never starts**
`getUserMedia` needs a secure context. `localhost` counts; a LAN IP over plain HTTP does
not. Also check the browser's site permissions — a previously denied camera prompt does
not re-appear.

**API returns `403` on enrollment**
Working as designed. Grant consent for that student first ([CLAUDE.md](../CLAUDE.md)
rule 3).

**`modelVersionAvailable: false`**
The section has no templates for the model version the client asked for. Enroll someone
first. The API will not fall back to another version's vectors
([ADR-0005](adr/0005-model-versioning.md)).

**`404` from `/config/thresholds/:modelVersion`**
No thresholds are configured for that version. Add them to
`packages/model-config/thresholds.json`, backed by a harness report. Refusing beats
serving another version's numbers.

**`P1001: Can't reach database server`**
Postgres isn't up, or you're pointing at `5432` instead of `5433`. `docker compose ps`.

**Prisma complains the `facemark_app` role does not exist**
`prisma:deploy` creates it. Run migrations before starting the API.

**Flutter: "missing w600k_mbf.onnx"**
Run `pnpm --filter @facemark/admin fetch:model` from the repo root first, then
`dart run tool/fetch_assets.dart` from `apps/mobile`.

**Flutter app can't reach the API**
`localhost` on a phone is the phone. Pass
`--dart-define=API_URL=http://<your-lan-ip>:3001/api/v1` and add that origin to
`CORS_ORIGINS`.

**A face matches the wrong student, or nothing matches**
Check the honest answer first: thresholds are provisional and uncalibrated, and
enrollment (MediaPipe, browser) uses a different detector from mobile matching (ML Kit).
See the [known limitations](../README.md#known-limitations) — this may be the documented
cross-stack gap rather than a bug you introduced.

---

## Where to go next

| | |
|---|---|
| The API surface | [`api-reference.md`](api-reference.md) |
| What's built and what isn't | [`status.md`](status.md) |
| What the demo omits, and why | [`DEMO-SCOPE.md`](DEMO-SCOPE.md) |
| Why anything is the way it is | [`adr/`](adr/) |
| Contributing | [`../CONTRIBUTING.md`](../CONTRIBUTING.md) |
