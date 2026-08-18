"""Property tests for the group-mode assignment (ADR-0010).

These are the properties the Flutter implementation must also satisfy.
"""

from __future__ import annotations

import numpy as np
import pytest

from facemark_eval.assignment import UNASSIGNED, assign, deduplicate_tracks, first_pass_resolution


def test_no_student_is_assigned_twice() -> None:
    rng = np.random.default_rng(1)
    sim = rng.uniform(0.4, 0.9, size=(12, 20))
    result = assign(sim, sink_score=0.3)
    assigned = result.student_index[result.student_index != UNASSIGNED]
    assert len(assigned) == len(set(assigned.tolist()))


def test_face_below_sink_is_declined_not_force_matched() -> None:
    """The core ADR-0010 property: a plain Hungarian solve would match this face."""
    sim = np.array([[0.9, 0.1], [0.2, 0.15]])
    result = assign(sim, sink_score=0.5)
    assert result.student_index[0] == 0
    assert result.student_index[1] == UNASSIGNED
    assert np.isnan(result.score[1])


def test_every_face_can_decline_independently() -> None:
    """A single shared sink column would let only one face be unknown."""
    sim = np.full((5, 3), 0.1)
    result = assign(sim, sink_score=0.5)
    assert result.n_sink == 5
    assert np.all(result.student_index == UNASSIGNED)


def test_adding_a_non_enrolled_face_does_not_perturb_other_assignments() -> None:
    """A visitor walking into frame must not change who else is recognised."""
    sim = np.array([[0.9, 0.2, 0.1], [0.1, 0.85, 0.2], [0.2, 0.1, 0.88]])
    before = assign(sim, sink_score=0.5)

    intruder = np.array([[0.30, 0.28, 0.31]])  # resembles nobody enough to clear the sink
    after = assign(np.vstack([sim, intruder]), sink_score=0.5)

    assert np.array_equal(after.student_index[:3], before.student_index)
    assert after.student_index[3] == UNASSIGNED


def test_students_may_be_left_unassigned_at_no_penalty() -> None:
    """A student who appears in no shot is simply not matched (absent, per ADR-0009)."""
    sim = np.array([[0.9, 0.2, 0.1]])
    result = assign(sim, sink_score=0.5)
    assert result.student_index.tolist() == [0]
    assert result.student_index.size == 1, "one face in, one decision out"


def test_joint_assignment_beats_greedy_on_lookalikes() -> None:
    """Two faces both scoring highest on the same student must not both claim them.

    Greedy argmax assigns student 0 twice. The joint solve gives student 0 to the face
    that wants them more and routes the other to its second choice.
    """
    sim = np.array([[0.90, 0.70], [0.85, 0.80]])
    result = assign(sim, sink_score=0.3)
    assert sorted(result.student_index.tolist()) == [0, 1]
    assert result.student_index[0] == 0


def test_empty_input_returns_empty_result() -> None:
    result = assign(np.empty((0, 5)), sink_score=0.5)
    assert result.student_index.size == 0
    assert result.n_sink == 0


def test_non_2d_similarity_is_rejected() -> None:
    with pytest.raises(ValueError, match="2-D"):
        assign(np.array([0.1, 0.2]), sink_score=0.5)


def test_dedup_never_merges_two_faces_from_the_same_shot() -> None:
    """Two faces in one photo are two different people, however similar. Twins stay split."""
    identical = np.array([[1.0, 0.0], [1.0, 0.0]])
    shots = np.array(["shot-1", "shot-1"], dtype=object)
    tracks = deduplicate_tracks(identical, shots, threshold=0.5)
    assert tracks[0] != tracks[1]


def test_dedup_merges_the_same_person_across_shots() -> None:
    embeddings = np.array([[1.0, 0.0], [0.99, 0.14], [0.0, 1.0]])
    embeddings /= np.linalg.norm(embeddings, axis=1, keepdims=True)
    shots = np.array(["shot-1", "shot-2", "shot-2"], dtype=object)
    tracks = deduplicate_tracks(embeddings, shots, threshold=0.9)
    assert tracks[0] == tracks[1]
    assert tracks[2] != tracks[0]


def test_first_pass_resolution_excludes_non_enrolled_faces() -> None:
    """Per metrics-definitions §5, the denominator is enrolled students only."""
    result = assign(np.array([[0.9, 0.1], [0.1, 0.88], [0.2, 0.2]]), sink_score=0.3)
    truth = np.array([0, 1, UNASSIGNED], dtype=np.int64)
    correct, incorrect, unresolved = first_pass_resolution(result, truth, t_accept=0.7)
    assert (correct, incorrect, unresolved) == (2, 0, 0)


def test_first_pass_resolution_counts_a_wrong_confident_match_as_incorrect() -> None:
    result = assign(np.array([[0.9, 0.1]]), sink_score=0.3)
    truth = np.array([1], dtype=np.int64)
    correct, incorrect, unresolved = first_pass_resolution(result, truth, t_accept=0.7)
    assert (correct, incorrect, unresolved) == (0, 1, 0)
