"""Session-level projection — translating per-trial rates into what a teacher experiences.

Per-trial FAR is the right calibration metric and the wrong communication metric. A
40-student class produces ~1,560 impostor trials per session, so a "safe-sounding" FAR
of 0.1% naively implies more than one false accept *every session*.

This module computes the number that actually matters: expected **silent** false
accepts per session, after the uncertain band has diverted the borderline cases to
teacher review. See ``docs/metrics-definitions.md`` §3.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .metrics import far_at
from .trials import SectionScores, TrialSet

DEFAULT_CLASS_SIZE = 40


@dataclass(frozen=True)
class SessionProjection:
    """Expected per-session outcomes for a class of ``class_size`` students."""

    class_size: int
    mean_gallery_size: float
    n_faces_simulated: int

    silent_false_accepts: float
    uncertain_faces: float
    correct_accepts: float
    unknown_faces: float
    missed_genuine: float

    naive_false_accepts: float
    """The per-trial extrapolation ``n × (n-1) × FAR``, with no band and no assignment.

    Reported to show how much of the safety margin comes from the UX rather than the
    model. If this is large and ``silent_false_accepts`` is small, the uncertain band is
    doing the work — and shrinking it to save teacher taps will cost correctness.
    """


def project(
    trials: TrialSet,
    per_section: list[SectionScores],
    t_accept: float,
    t_reject: float,
    *,
    class_size: int = DEFAULT_CLASS_SIZE,
) -> SessionProjection:
    """Simulate per-face outcomes, then scale to a class of ``class_size``.

    The simulation is **greedy argmax per face**, not the joint assignment. That is
    deliberate: greedy is what individual-scan mode does, and it upper-bounds the error
    of group mode, whose one-to-one constraint can only suppress impostor wins. A model
    that passes here passes in both modes.
    """
    outcomes = {"correct": 0, "silent_fa": 0, "uncertain": 0, "unknown": 0, "missed": 0}
    gallery_sizes: list[int] = []
    n_faces = 0

    for sec in per_section:
        if sec.scores.size == 0:
            continue
        gallery_sizes.append(int(sec.students.size))
        n_faces += int(sec.scores.shape[0])

        best_idx = sec.scores.argmax(axis=1)
        best = sec.scores[np.arange(sec.scores.shape[0]), best_idx]

        section_trials = trials.select(np.isin(trials.probe_row, sec.probe_rows))
        genuine_student = _genuine_student_per_probe(section_trials, sec)
        is_correct_pick = sec.students[best_idx] == genuine_student
        has_genuine = genuine_student != None  # noqa: E711 — object array, `is not None` won't vectorise

        accepted = best >= t_accept
        uncertain = (best >= t_reject) & (best < t_accept)

        outcomes["correct"] += int(np.count_nonzero(accepted & is_correct_pick))
        outcomes["silent_fa"] += int(np.count_nonzero(accepted & ~is_correct_pick))
        outcomes["uncertain"] += int(np.count_nonzero(uncertain))
        outcomes["unknown"] += int(np.count_nonzero(best < t_reject))
        outcomes["missed"] += int(np.count_nonzero(has_genuine & ~accepted))

    if n_faces == 0:
        raise ValueError("no probe faces to project from")

    mean_gallery = float(np.mean(gallery_sizes)) if gallery_sizes else 0.0
    scale = class_size / n_faces

    return SessionProjection(
        class_size=class_size,
        mean_gallery_size=mean_gallery,
        n_faces_simulated=n_faces,
        silent_false_accepts=outcomes["silent_fa"] * scale,
        uncertain_faces=outcomes["uncertain"] * scale,
        correct_accepts=outcomes["correct"] * scale,
        unknown_faces=outcomes["unknown"] * scale,
        missed_genuine=outcomes["missed"] * scale,
        naive_false_accepts=(class_size * (class_size - 1) * far_at(trials.impostor, t_accept)),
    )


def _genuine_student_per_probe(section_trials: TrialSet, sec: SectionScores) -> np.ndarray:
    """For each probe row in ``sec``, the gallery student it genuinely belongs to.

    ``None`` for faces of people who are not enrolled in this section — the ADR-0010
    sink population, which can only ever produce a false accept.
    """
    lookup: dict[int, object] = {}
    genuine_rows = section_trials.probe_row[section_trials.is_genuine]
    genuine_students = section_trials.gallery_student[section_trials.is_genuine]
    for row, student in zip(genuine_rows, genuine_students, strict=True):
        lookup[int(row)] = student
    return np.array([lookup.get(int(r)) for r in sec.probe_rows], dtype=object)
