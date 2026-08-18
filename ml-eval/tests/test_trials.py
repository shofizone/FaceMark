from __future__ import annotations

import json

import numpy as np
import pandas as pd
import pytest

from facemark_eval import dataset as dataset_mod
from facemark_eval import trials


def _write(tmp_path, embeddings, rows):
    d = tmp_path / "ds"
    d.mkdir()
    np.save(d / "embeddings.npy", np.asarray(embeddings, dtype=np.float32))
    pd.DataFrame(rows).to_csv(d / "manifest.csv", index=False)
    (d / "meta.json").write_text(json.dumps({"model_version": "test"}))
    return d


def _row(face_id, student_id, role, section="SEC-01", **kw):
    return {
        "face_id": face_id,
        "student_id": student_id,
        "section_id": section,
        "role": role,
        "capture": "individual",
        "face_px": 120,
        "lighting": "overhead",
        "session_id": "s0",
        **kw,
    }


def test_score_is_max_over_templates_not_mean(tmp_path) -> None:
    """A student with one great and one poor template must score on the great one."""
    probe = [1.0, 0.0, 0.0]
    embeddings = [
        probe,
        [1.0, 0.0, 0.0],  # perfect template
        [0.0, 1.0, 0.0],  # orthogonal template
        [0.0, 0.0, 1.0],  # other student
    ]
    rows = [
        _row("p", "STU-A", "probe"),
        _row("t1", "STU-A", "template"),
        _row("t2", "STU-A", "template"),
        _row("t3", "STU-B", "template"),
    ]
    ts, _ = trials.build(dataset_mod.load(_write(tmp_path, embeddings, rows)))

    assert ts.genuine.size == 1
    assert ts.genuine[0] == pytest.approx(1.0), "max over templates, not mean (which would be 0.5)"


def test_trials_never_cross_section_boundaries(tmp_path) -> None:
    """ADR-0006: a probe is only ever compared against its own section's gallery."""
    embeddings = np.eye(4, dtype=np.float32)
    rows = [
        _row("p", "STU-A", "probe", section="SEC-01"),
        _row("t1", "STU-A", "template", section="SEC-01"),
        _row("t2", "STU-B", "template", section="SEC-01"),
        _row("t3", "STU-C", "template", section="SEC-02"),
    ]
    ts, per_section = trials.build(dataset_mod.load(_write(tmp_path, embeddings, rows)))

    assert set(ts.gallery_student) == {"STU-A", "STU-B"}, "STU-C is in another section"
    assert len(ts) == 2
    assert {s.section for s in per_section} == {"SEC-01"}, "SEC-02 has no probes"


def test_non_enrolled_probe_produces_only_impostor_trials(tmp_path) -> None:
    """The ADR-0010 sink population: faces of people on nobody's roster."""
    embeddings = np.eye(3, dtype=np.float32)
    rows = [
        _row("u", "UNKNOWN-001", "probe"),
        _row("t1", "STU-A", "template"),
        _row("t2", "STU-B", "template"),
    ]
    ds = dataset_mod.load(_write(tmp_path, embeddings, rows))
    ts, _ = trials.build(ds)

    assert ts.genuine.size == 0
    assert ts.impostor.size == 2
    assert not ds.manifest.loc[0, "is_enrolled_subject"]


def test_trial_count_is_probes_times_gallery_students(synthetic_trials) -> None:
    ts, per_section = synthetic_trials
    expected = sum(s.scores.size for s in per_section)
    assert len(ts) == expected


def test_every_probe_of_an_enrolled_student_has_exactly_one_genuine_trial(
    synthetic_dataset, synthetic_trials
) -> None:
    ts, _ = synthetic_trials
    genuine_rows = ts.probe_row[ts.is_genuine]
    assert len(genuine_rows) == len(set(genuine_rows.tolist()))

    enrolled_probes = synthetic_dataset.manifest.query("role == 'probe' and is_enrolled_subject")
    assert set(genuine_rows.tolist()) == set(enrolled_probes.index.tolist())


def test_select_preserves_array_alignment(synthetic_trials) -> None:
    ts, _ = synthetic_trials
    mask = ts.score > np.median(ts.score)
    subset = ts.select(mask)
    assert len(subset) == int(mask.sum())
    assert np.array_equal(subset.score, ts.score[mask])
    assert np.array_equal(subset.is_genuine, ts.is_genuine[mask])
    assert np.array_equal(subset.probe_subject, ts.probe_subject[mask])
