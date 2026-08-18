# Security Policy

FaceMark processes biometric data. A vulnerability here does not leak a password someone
can rotate — it leaks a face, which nobody can change. Please treat it accordingly.

## Reporting a vulnerability

**Do not open a public issue.**

Use GitHub's private reporting: **Security → Report a vulnerability** on
<https://github.com/shofizone/facemark>. If that is unavailable, email the maintainer
listed on the repository profile with `SECURITY` in the subject.

Please include what you can:

- what you found, and what an attacker gets from it
- steps to reproduce, or a proof of concept
- the commit or version you tested
- whether you believe it is already public

**Never include real biometric data in a report.** No face photos, no crops, no embedding
dumps — not even as "evidence". Describe the input; synthesise it if a sample is genuinely
needed. A report containing real face data has itself become an incident.

### What to expect

| | |
|---|---|
| Acknowledgement | within 5 working days |
| Initial assessment | within 10 working days |
| Fix or mitigation plan | communicated with the assessment |
| Credit | offered in the release notes unless you prefer otherwise |

This is a small, unfunded project with no on-call rota. There is no bounty. Response is
best-effort and honest about its limits, which is why those numbers are working days.

## Scope

**In scope** — anything that could expose biometric data or corrupt the attendance record:

- Auth: token handling, refresh rotation and reuse detection, device binding, RBAC bypass,
  cross-institution or cross-section data access
- Any path that stores or reads face templates **without a consent check**
- Any path that creates an attendance record **without human confirmation**
- Anything that mutates or deletes from `audit_logs`, or defeats the append-only grants
  and trigger ([ADR-0008](docs/adr/0008-append-only-audit-log.md))
- Embeddings, crops, or photos leaking into logs, crash reports, analytics, or error
  responses
- Cross-model-version matching, or thresholds sourced from anywhere but server config
- SQL injection, SSRF, XSS, dependency vulnerabilities with a plausible exploit path

**Out of scope** — known and documented, not news:

- Everything in [README § Known limitations](README.md#known-limitations). In particular:
  **there is no anti-spoofing**, so a printed photo or a phone screen will pass. That is
  known missing work, not a vulnerability report.
- Demo-grade auth storage: tokens in `sessionStorage` (browser) and memory (mobile).
  Documented; production wants httpOnly cookies and Keychain/Keystore.
- Hard-coded development credentials in `apps/api/.env.example`, `prisma/seed.ts`, and the
  Flutter `--dart-define` defaults. They are labelled dev-only and the seed refuses to run
  with `NODE_ENV=production`.
- Missing rate limiting, CSP, and security headers on the demo apps.
- Reports from automated scanners with no demonstrated impact.

If you are unsure whether something is in scope, report it.

## Deploying this safely

If you run FaceMark anywhere real, you are a biometric data controller. Beyond the code:

1. **Rotate every secret.** The committed `.env.example` values are labelled `dev-only`
   because they are. `openssl rand -base64 48`.
2. **Keep the two database roles separate.** The application must connect as
   `facemark_app`, never as the schema owner. That separation is the only reason the
   audit log is actually append-only.
3. **Do a DPIA before the first live session**, and have a lawful basis under GDPR
   Article 9 or your local equivalent. [`docs/consent/`](docs/consent/) has drafts. They
   are drafts, not legal advice.
4. **Test the erasure path.** Consent revocation must delete templates and propagate
   tombstones to every synced device. There is a runbook:
   [`docs/runbooks/consent-revocation.md`](docs/runbooks/consent-revocation.md).
5. **Encrypt biometric storage at rest**, restrict access to named individuals, and log
   access to it.
6. **Verify telemetry scrubbing with a test**, not a review. Rule 2 in
   [`CLAUDE.md`](CLAUDE.md).
7. **Set a retention limit and a destruction date, with a named owner.** An indefinitely
   retained face gallery is a liability that grows.
8. **Replace the model.** The bundled weights are non-commercial research only — see
   [`NOTICE`](NOTICE).

## Disclosure

Coordinated disclosure. We will agree a timeline with you; 90 days from the initial report
is the default if we cannot agree on something shorter. If a vulnerability is being
actively exploited, we will publish a mitigation immediately rather than wait for a fix.

## Supported versions

There is no released version. `main` is the only supported branch.
