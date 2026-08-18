# Demo Scope

What this build is for, what was deliberately left out, and what could not be left out
without making it a mock.

A face-attendance demo can be honest or impressive, and the two pull in opposite
directions. Everything below is an argument about which parts had to be real.

---

## What the demo has to show

One loop, working, on a laptop:

1. Enroll a few faces — quality gates reject bad captures with a specific reason
2. Point a camera at a group
3. Watch a roster get **drafted**: matched / uncertain / not-recognised
4. Fix anything wrong, confirm

Everything else is in service of that loop being real rather than staged.

## Cut, and why

| Cut | Why it costs nothing here |
|---|---|
| Outbox, delta sync, push-triggered refresh | These exist because a classroom has bad wifi. One machine has no network partition to survive. |
| Queue workers | Embedding runs inline. There is no queue depth to manage with 10 students. |
| Anti-spoof, red team | Nobody is defrauding a demo. It is also the single largest piece of missing work — see [`status.md`](status.md). |
| Reports, CSV/PDF, audit viewer | The audit log still *records*; there is just no screen for reading it. |
| Multi-tenancy, RBAC depth | One institution, three seeded users. |
| Offline session handling | Requires the sync layer that is already cut. |
| CRUD admin screens | The seed creates a section; Prisma Studio edits it. Screens are effort with nothing to show. |

## Kept, and why

| Kept | Why it survives the cut |
|---|---|
| **Real ArcFace embeddings** | Swap these for a toy and the whole thing is a mock. This is the substance. |
| **Dual threshold + uncertain band** ([ADR-0002](adr/0002-dual-threshold-decisions.md)) | The best idea in the design, and the only one a viewer can *see* — amber rows are the system admitting it isn't sure. |
| **Hungarian with unknown sink** ([ADR-0010](adr/0010-unknown-sink-in-assignment.md)) | Walk a stranger into frame and they show as "not recognised" instead of being marked present. That is the demo moment. |
| **Teacher confirms** ([ADR-0009](adr/0009-absence-is-derived-at-session-close.md)) | Nothing is saved without a human. Cutting this would make it a different product. |
| **Eval harness** | It is what separates this from every other face-attendance repository: a way to be *wrong on purpose* about the model and find out. |
| **Append-only audit log** | Enforced by the database, not by convention. Cheap to keep, impossible to retrofit honestly. |
| **Consent gate** | ~50 lines, and it is rule 3 in [`CLAUDE.md`](../CLAUDE.md). A system that can enroll without consent is not this system with a bug; it is a different system. |
| **Cross-stack parity fixtures** | Two client stacks that disagree about preprocessing fail *silently*. This is the only check that turns that into a red build. |

## Architecture, as demoed

```text
Browser (Next.js)                          API (NestJS)
  MediaPipe FaceLandmarker  ──┐
    → 5-point ArcFace align   │  detect + embed happen client-side,
    → 112×112 crop            │  exactly as they do on the phone
    → ORT Web (w600k_mbf)     │
    → 512-d, L2-normalised  ──┘
    → cosine vs section gallery                Postgres
    → Hungarian + unknown sink        ←──►     - templates
    → roster UI, teacher confirms              - sessions, records
                                               - audit log (append-only)
```

The client-side pipeline is not a shortcut — it is the same on-device architecture the
design calls for ([ADR-0003](adr/0003-offline-first-single-device.md)), running in a
browser instead of on a phone. The Flutter app runs the identical pipeline, against the
identical model file, on real hardware.

## ⚠️ Model licence

The demo uses **InsightFace `buffalo_s` (`w600k_mbf`)** — MobileFaceNet trained with
ArcFace on WebFace600K.

**These weights are licensed for non-commercial research use only.** That is fine for a
demo or a portfolio piece, and it is not fine for a product.

If this is ever deployed commercially, the model must be swapped for one with a permissive
licence, and the swap must clear the `ship` gate in [`../ml-eval`](../ml-eval/) first —
which is precisely what the harness and `model_version` pinning exist to make survivable.

Recorded in [`../NOTICE`](../NOTICE) and
[`../packages/model-config/README.md`](../packages/model-config/README.md) too, because
those are where someone will look.

## Still true

Your own face and consenting adults only. A real student's face re-activates every consent
requirement in [`consent/`](consent/) *before* the photo is taken. See
[`status.md`](status.md#whose-face-you-may-use).
