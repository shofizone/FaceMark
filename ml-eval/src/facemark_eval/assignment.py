"""Group-mode assignment with an unknown sink.

Implements [ADR-0010](../../../docs/adr/0010-unknown-sink-in-assignment.md). A plain
Hungarian solve assigns *every* detected face to *some* student, which means the
teacher, a visitor, or a face on a poster gets marked present. The sink is what lets
the solver decline.

This module is the reference implementation. The Flutter version must agree
with it on the same inputs.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import numpy.typing as npt
from scipy.optimize import linear_sum_assignment

#: Cost assigned to structurally forbidden cells. Large enough never to be chosen,
#: finite because ``linear_sum_assignment`` rejects infinities.
_FORBIDDEN = 1e6

UNASSIGNED = -1


@dataclass(frozen=True)
class Assignment:
    """Result of assigning detected faces to gallery students."""

    student_index: npt.NDArray[np.int64]  # per face: gallery column, or UNASSIGNED
    score: npt.NDArray[np.float64]  # per face: similarity of the assignment, NaN if sink

    @property
    def n_sink(self) -> int:
        return int(np.count_nonzero(self.student_index == UNASSIGNED))


def assign(similarity: npt.NDArray[np.float64], sink_score: float) -> Assignment:
    """One-to-one assign faces to students, declining below ``sink_score``.

    ``similarity`` is ``(n_faces, n_students)`` cosine similarity. Each face is assigned
    to at most one student and each student to at most one face. A face whose best
    available similarity does not beat ``sink_score`` is assigned to the sink.

    Students may be left unassigned at no penalty — a student who appears in no shot is
    simply not matched, and becomes absent at session close per ADR-0009.
    """
    if similarity.ndim != 2:
        raise ValueError(f"similarity must be 2-D, got shape {similarity.shape}")
    n_faces, n_students = similarity.shape
    if n_faces == 0:
        return Assignment(
            student_index=np.empty(0, dtype=np.int64), score=np.empty(0, dtype=np.float64)
        )

    # Augment with one private sink column per face, so any number of faces may decline
    # independently. A single shared sink column would let only one face be unknown.
    augmented = np.full((n_faces, n_students + n_faces), _FORBIDDEN, dtype=np.float64)
    augmented[:, :n_students] = -similarity
    augmented[np.arange(n_faces), n_students + np.arange(n_faces)] = -sink_score

    rows, cols = linear_sum_assignment(augmented)

    student_index = np.full(n_faces, UNASSIGNED, dtype=np.int64)
    score = np.full(n_faces, np.nan, dtype=np.float64)
    for r, c in zip(rows, cols, strict=True):
        if c < n_students:
            student_index[r] = c
            score[r] = similarity[r, c]
    return Assignment(student_index=student_index, score=score)


def deduplicate_tracks(
    embeddings: npt.NDArray[np.float64],
    shot_ids: npt.NDArray[np.object_],
    *,
    threshold: float = 0.75,
) -> npt.NDArray[np.int64]:
    """Group faces across shots into tracks, returning a track id per face.

    Deduplication is by embedding similarity plus different-shot membership, **not** by
    bounding-box IoU: the camera moves between shots, so spatial overlap means nothing.
    Two faces in the *same* shot are always distinct people and are never merged, which
    is the constraint that stops identical twins collapsing into one track.

    Returns an array of track ids; assignment then runs once per track.
    """
    n = embeddings.shape[0]
    track = np.arange(n, dtype=np.int64)
    if n == 0:
        return track

    sim = embeddings @ embeddings.T
    for i in range(n):
        for j in range(i + 1, n):
            if shot_ids[i] == shot_ids[j]:
                continue  # same photo ⇒ two different people, by construction
            if sim[i, j] >= threshold:
                merged, absorbed = min(track[i], track[j]), max(track[i], track[j])
                track[track == absorbed] = merged
    return track


def first_pass_resolution(
    assignment: Assignment,
    truth_student_index: npt.NDArray[np.int64],
    t_accept: float,
) -> tuple[int, int, int]:
    """Return ``(correct, incorrect, unresolved)`` over faces of enrolled students.

    Per ``docs/metrics-definitions.md`` §5, the denominator is students actually present
    and visible in at least one shot. Faces of non-enrolled people (truth
    ``UNASSIGNED``) are excluded here and counted separately as sink behaviour.
    """
    enrolled = truth_student_index != UNASSIGNED
    accepted = enrolled & (assignment.score >= t_accept)
    correct = int(np.count_nonzero(accepted & (assignment.student_index == truth_student_index)))
    incorrect = int(np.count_nonzero(accepted & (assignment.student_index != truth_student_index)))
    unresolved = int(np.count_nonzero(enrolled)) - correct - incorrect
    return correct, incorrect, unresolved
