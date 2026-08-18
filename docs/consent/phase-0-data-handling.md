# Phase 0 Data Handling & Abbreviated DPIA — DRAFT

> **Engineering draft. Requires review and sign-off before collection begins.**

Covers the Phase 0 validation dataset only. The full DPIA, covering production
processing, is due before the first live session and is a separate document.


---

## Part 1 — Data handling

### 1.1 What exists

| Artifact | Sensitivity | Where |
|---|---|---|
| Raw photographs (individual + group) | Biometric, highest | Encrypted institutional storage, access-controlled |
| Aligned 112×112 face crops | Biometric | Same, derived on demand — not retained separately |
| Face templates (embeddings) | Biometric | Same, alongside the manifest |
| Manifest (IDs, demographics, conditions) | Personal | Same |
| Signed consent forms | Personal | Physical secure storage + scanned copy |
| Eval reports (aggregate statistics) | Not personal | `ml-eval/reports/`, git-ignored but shareable |

The eval reports are the only artifact that leaves the controlled environment. They
contain aggregate numbers and identify nobody.

### 1.2 Storage

- One access-controlled location. **No second copy.** Every additional copy is another
  thing that has to be found and destroyed on the destruction date, and the one that
  gets forgotten is the one that leaks.
- Encrypted at rest.
- Access log: who, when, what. Reviewed at Phase 0 exit.
- **Never**: personal laptops, personal phones, personal cloud drives, email
  attachments, chat apps, or any git repository.

### 1.3 Access

| Role | Access | Justification |
|---|---|---|
| Collection operator | Photos + manifest, write | Runs the sessions |
| Labeller (×2) | Group photos + manifest, write | Ground truth |
| ML engineer | Templates + manifest. **Photos only when diagnosing a specific failure**, logged | Analysis rarely needs the photos |
| Everyone else | None | — |

Access is by name, not by role in the abstract. The list of names goes in the access log
header and is reviewed at Phase 0 exit.

Note the ML engineer restriction: most analysis works on embeddings. Pulling up the
photographs should be a deliberate, logged act with a reason, not the default working
posture.

### 1.4 Destruction

**Destruction date: [TO BE FIXED AT SIGN-OFF — recommend 6 months from first
collection].**

Owner: **[NAME]**. Calendar reminder set at sign-off, plus one at 30 days prior.

Procedure:
1. Delete photographs, crops, templates, and manifest from the storage location.
2. Confirm no derived copies survive — check any analysis working directories and
   scratch space.
3. Retain: signed consent forms (as the record that consent existed), the access log,
   and the aggregate eval reports.
4. Record completion, with date and who performed it, in the Phase 0 exit notes.
5. Notify any participant who asked to be told.

If the project proceeds to production, this dataset is **still destroyed on schedule**.
Production runs on its own consent and its own data. Rolling a research dataset forward
into production use because it is convenient is exactly the failure this schedule
prevents.

### 1.5 Withdrawal

On withdrawal, within 7 days: delete that participant's photographs, templates, and
manifest rows; destroy group photographs in which they appear; exclude them from all
subsequent analysis. Record the withdrawal and the deletion.

Aggregate statistics already computed are not recalculated — they identify nobody.

### 1.6 Breach

If any of this data is exposed, or may have been: stop processing, notify **[NAME]**
immediately, preserve the access log, and notify affected participants. Do not
investigate quietly first.

---

## Part 2 — Abbreviated DPIA (Phase 0 collection)

Scoped to collecting and analysing the Phase 0 validation dataset. Not the product.

### 2.1 Nature and purpose

Collecting facial photographs from 40–60 consenting students, converting them to
embeddings, and computing accuracy statistics — to decide whether an attendance product
is technically viable and sufficiently fair to build.

No automated decision affects any participant. Nothing is used for attendance. The
output is a report of aggregate numbers.

### 2.2 Necessity and proportionality

**Is it necessary?** To answer "does face recognition work accurately and fairly on
students at this institution", yes — public benchmark results describe other
populations, other cameras, and other rooms. Building the product first and discovering
the answer in the pilot would expose far more students to a system that may not work.

**Is it proportionate?** The dataset is the smallest that can answer the question:
40–60 subjects is near the statistical floor (30 subjects is the minimum for a
non-provisional threshold recommendation; strata need ≥ 8 subjects each). Retention is
time-boxed. Nothing is shared externally.

**Could it be done less intrusively?** Options considered:

| Alternative | Why rejected |
|---|---|
| Use a public face dataset | Answers the question for a different population — which is the entire thing being tested |
| Use staff volunteers only | Wrong age distribution, wrong classroom conditions, too few people |
| Synthetic data | Measures the generator, not the model ([`ml-eval/src/facemark_eval/synth.py`](../../ml-eval/src/facemark_eval/synth.py)) |
| Skip Phase 0, validate during the pilot | Exposes far more students, for far longer, to an unvalidated system |

### 2.3 Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Data exposed / exfiltrated | Low | High — biometrics cannot be reissued | Single encrypted location, access control + logging, no personal devices, no git, time-boxed retention |
| Consent not genuinely free (students feel pressure from an institution that grades them) | **Medium** | Medium | Explicit no-penalty statement; independent contact route; non-participation invisible to teaching staff. **See 2.4** |
| Participant does not understand what is collected | Medium | Medium | Plain-language form, Bengali translation, questions invited, consent-taker attests to understanding |
| Data retained past the destruction date through inertia | **Medium** | Medium | Named owner, calendar reminders, destruction recorded in Phase 0 exit notes |
| Demographic data itself is sensitive | Medium | Low–Medium | Optional and self-reported; used only for aggregate fairness statistics; declining does not exclude participation |
| Group photos capture non-consenting bystanders | Medium | Medium | Controlled rooms; non-enrolled participants consent as participants; anyone unconsented is excluded from analysis and the image destroyed |
| Findings used to justify deployment without production consent | Low | High | Phase 0 and production consent are explicitly separate ([README](README.md)) |

### 2.4 The risk worth dwelling on

**Consent from students to their own institution is not obviously free.** The
institution grades them. "Voluntary" on a form does not by itself remove that pressure.

Controls: recruitment is not done by anyone who teaches the participants; non-participation
is not recorded anywhere teaching staff can see; the form states the no-penalty position
explicitly; and an independent contact route exists for concerns.

This risk is **reduced, not eliminated**. It should be stated as such at sign-off rather
than declared resolved. If the reviewer is uncomfortable, the honest alternative is
recruitment from students not currently taught by anyone on the project.

### 2.5 Legal basis

Explicit consent, freely given, specific, informed, and withdrawable — GDPR Article
9(2)(a) class, adopted as the safe superset per §7.4 of the development plan.

Bangladesh's data protection legislation is evolving; **the reviewer should confirm
current requirements at sign-off** rather than relying on this document's date.

### 2.6 Outcome

- [ ] Reviewed by: **[NAME, ROLE]** — date: __________
- [ ] Residual risk accepted / rejected / accepted with conditions: __________
- [ ] Destruction date fixed: __________
- [ ] Destruction owner: __________
- [ ] Conditions imposed: __________

**Collection may not begin until every box above is filled in.**

---

*Version 0.1-draft · Supersedes nothing · Superseded by the full production DPIA for
production processing only; this document continues to govern the Phase 0 dataset until
it is destroyed.*
