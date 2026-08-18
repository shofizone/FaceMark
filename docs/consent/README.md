# Consent artifacts

Templates and a worked example for collecting face data lawfully. Reusable — but read the
warning first.

> **"Phase 0" in these documents** means the offline validation study: a fixed-duration
> study that measures whether the accuracy targets are reachable at all, run before the
> system is trusted with anything and capable of concluding that it isn't. It is a
> different activity from taking attendance, which is why it needs its own consent.
> See [`../status.md`](../status.md#a-note-on-terminology).

> **These are engineering drafts, not legal advice.** Every document here needs review
> and sign-off by whoever owns legal/institutional approval before it is shown to a
> single student. The drafts exist so that review has something concrete to react to,
> and so nobody is tempted to start collecting while the paperwork is "being sorted".

| Document | Purpose | Status |
|---|---|---|
| [`phase-0-consent-form.md`](phase-0-consent-form.md) | Consent for the Phase 0 validation dataset only | 🟡 draft, needs review |
| [`phase-0-data-handling.md`](phase-0-data-handling.md) | Retention, access, destruction + abbreviated DPIA for Phase 0 collection | 🟡 draft, needs review |

## Two consents, not one

Phase 0 consent and production consent are **different**, and conflating them is a
mistake that cannot be undone later.

| | Phase 0 | Production |
|---|---|---|
| Purpose | Building and validating a model; deciding whether the project proceeds | Taking attendance |
| Duration | Fixed, with a stated destruction date | Ongoing, per enrolment |
| Raw photos | Retained until the destruction date, then destroyed | Retained for model re-embedding ([ADR-0005](../adr/0005-model-versioning.md)) |
| Captured by | Research capture harness | Admin panel |
| Withdrawal effect | Data removed from the dataset and destroyed | Templates deleted, student moves to non-biometric fallback |

A student consenting to Phase 0 has **not** consented to production use. Production
consent is captured separately, through the admin panel, with its own record.

## The rule this enforces

[`CLAUDE.md`](../../CLAUDE.md) rule 3: consent before capture, always. No consent record
→ non-biometric fallback. There is no code path that embeds a photo without a consent
check upstream.

For Phase 0 there is no code path at all yet — the control is procedural, which makes it
weaker, which is why the destruction date and the access log matter more here than they
will once the product enforces it.
