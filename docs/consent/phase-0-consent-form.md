# Phase 0 Consent Form — DRAFT

> **Engineering draft. Requires legal and institutional review before use.**
> Reviewers: please check in particular §"How long we keep it", §"Withdrawing", and
> whether guardian consent is required for any participant under 18 in this
> jurisdiction. Translate to Bengali; both language versions are equally authoritative
> and the participant chooses which they sign.

---

## Participation in face recognition testing

**What this is.** [Institution] is testing whether a face recognition system could be
used to take class attendance. Before building it, we need to find out whether it works
accurately and fairly on students here. That is what this test is for.

**This is not attendance.** Nothing collected here affects your attendance record, your
grades, or your standing. It is a technical test.

**Participation is voluntary.** You may decline. If you decline, nothing happens — there
is no penalty, no one is told, and you will not be asked to justify it. If the system is
later deployed, students who decline face recognition will have their attendance taken
another way, and that option will always exist.

---

### What we would collect

- **Photographs of your face** — about 6–8 individual photos, plus group photographs of
  the classroom taken on several days.
- **A mathematical summary of your face** ("face template") calculated from those
  photographs. It is a list of numbers. It cannot be turned back into a photograph.
- **Some information about you**, which you provide yourself and may decline to give:
  skin tone (using a reference card we will show you), age range, gender, and whether
  you wear glasses or a head covering.

**Why we ask about appearance.** Face recognition systems are known to work less well
for some groups of people than others. The only way to find out whether that is true of
this system, for students here, is to measure it. If we do not collect this information,
we cannot check for that unfairness — we can only hope it is absent. You may decline
any of these questions and still take part.

### What we would use it for

Only to measure how accurately the system recognises faces, and to decide whether the
project continues. Specifically:

- calculating how often the system identifies people correctly
- checking whether it works less well for some groups than others
- deciding whether the project goes ahead at all

### What we would **not** do

- We will not use it to take real attendance.
- We will not share your photographs or your face template with anyone outside the
  project team.
- We will not sell it, publish it, or add it to any public dataset.
- We will not use it to train or improve a face recognition model. [^1]
- We will not use it to identify you anywhere else.

[^1]: The system uses a fixed, pre-existing model. Your photographs are used to *test*
it, not to build it. (See [ADR-0001](../adr/0001-closed-set-matching.md).)

### How long we keep it

Until **[DESTRUCTION DATE — to be fixed at sign-off; recommend 6 months from
collection]**, after which all photographs, templates, and identifying information from
this test are permanently deleted.

We will confirm to you when the deletion has happened, if you ask.

### Where it is kept

On access-controlled institutional storage, encrypted. A record is kept of everyone who
accesses it. Photographs are never stored on anyone's personal phone or laptop, and
never placed anywhere publicly reachable.

### Withdrawing

You may withdraw at any time, for any reason, without explanation — during the test or
afterwards, up until the destruction date.

Contact: **[NAME, ROLE, EMAIL, PHONE]**

On withdrawal, everything collected from you is deleted, normally within 7 days. If
results have already been calculated, the numbers themselves stay (they are aggregate
statistics that identify nobody), but your photographs, template, and information are
destroyed and you are removed from any future analysis.

### Group photographs

Some photographs are of the whole classroom, so other people will appear in them. Only
people who have consented are analysed. If you withdraw, your face is excluded from
analysis and the group photographs containing you are destroyed on the same schedule as
everything else.

### Risks

The main risk is that face data is sensitive. If it were exposed, it could in principle
be used to identify you elsewhere — and unlike a password, you cannot change your face.
The protections above exist to make that unlikely: encryption, access control, access
logging, no copies on personal devices, and a hard destruction date.

We are telling you this plainly rather than burying it, because you should be able to
weigh it.

### Questions

**[NAME, ROLE, CONTACT]**

If you have a concern you would rather not raise with the project team:
**[INDEPENDENT CONTACT — institutional ethics or student welfare]**

---

## Consent

Please tick each box you agree to. You may take part while leaving the optional boxes
unticked.

- [ ] I have read and understood this form, and I have had the chance to ask questions.
- [ ] I understand participation is voluntary and I can withdraw at any time up to the
      destruction date, without giving a reason and without penalty.
- [ ] I agree to photographs of my face being taken and used for the testing described
      above, until the destruction date.
- [ ] I understand these photographs will not be used to take real attendance.

*Optional:*
- [ ] I agree to provide information about my appearance (skin tone, age range, gender,
      glasses, head covering) so the system can be checked for fairness.
- [ ] I would like to be told the results of the test.

**Participant**

Name: ______________________  Student ID: ______________________

Signature: __________________  Date: ______________

**Guardian** *(required if the participant is under 18)*

Name: ______________________  Relationship: ______________________

Signature: __________________  Date: ______________

**Person taking consent** — confirms the participant had the opportunity to ask
questions and appeared to understand.

Name: ______________________  Signature: __________________  Date: ____________

---

*Form version: 0.1-draft · Retain the signed original; record the reference in the
dataset's `meta.json` `consent_ref` field.*
