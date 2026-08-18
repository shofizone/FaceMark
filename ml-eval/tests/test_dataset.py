from __future__ import annotations

import json

import numpy as np
import pandas as pd
import pytest

from facemark_eval import dataset as dataset_mod


def _make(tmp_path, embeddings, rows, meta=None):
    d = tmp_path / "ds"
    d.mkdir(exist_ok=True)
    np.save(d / "embeddings.npy", np.asarray(embeddings, dtype=np.float32))
    pd.DataFrame(rows).to_csv(d / "manifest.csv", index=False)
    (d / "meta.json").write_text(json.dumps(meta or {"model_version": "test"}))
    return d


def _rows(n, roles):
    return [
        {
            "face_id": f"f{i}",
            "student_id": f"STU-{i % 2}",
            "section_id": "SEC-01",
            "role": roles[i],
            "capture": "individual",
            "face_px": 120,
            "lighting": "overhead",
            "session_id": "s0",
        }
        for i in range(n)
    ]


def test_row_count_mismatch_is_an_error_not_a_truncation(tmp_path) -> None:
    """Silent truncation here would misalign every label in the dataset."""
    d = _make(tmp_path, np.eye(4), _rows(3, ["template", "template", "probe"]))
    with pytest.raises(dataset_mod.DatasetError, match="row alignment"):
        dataset_mod.load(d)


def test_missing_required_column_is_rejected(tmp_path) -> None:
    rows = _rows(2, ["template", "probe"])
    for r in rows:
        del r["lighting"]
    with pytest.raises(dataset_mod.DatasetError, match="missing required columns"):
        dataset_mod.load(_make(tmp_path, np.eye(2), rows))


def test_dataset_without_probes_is_rejected(tmp_path) -> None:
    with pytest.raises(dataset_mod.DatasetError, match="no probes"):
        dataset_mod.load(_make(tmp_path, np.eye(2), _rows(2, ["template", "template"])))


def test_duplicate_face_id_is_rejected(tmp_path) -> None:
    rows = _rows(2, ["template", "probe"])
    rows[1]["face_id"] = rows[0]["face_id"]
    with pytest.raises(dataset_mod.DatasetError, match="face_id must be unique"):
        dataset_mod.load(_make(tmp_path, np.eye(2), rows))


def test_embeddings_are_normalised_on_load_regardless_of_input(tmp_path) -> None:
    """An unnormalised gallery yields plausible-looking but wrong similarity scores."""
    raw = np.array([[3.0, 4.0, 0.0], [0.0, 5.0, 0.0]], dtype=np.float32)
    ds = dataset_mod.load(_make(tmp_path, raw, _rows(2, ["template", "probe"])))
    norms = np.linalg.norm(ds.embeddings, axis=1)
    assert np.allclose(norms, 1.0, atol=1e-6)


def test_zero_vector_does_not_produce_nan(tmp_path) -> None:
    raw = np.array([[0.0, 0.0, 0.0], [1.0, 0.0, 0.0]], dtype=np.float32)
    ds = dataset_mod.load(_make(tmp_path, raw, _rows(2, ["template", "probe"])))
    assert not np.isnan(ds.embeddings).any()


def test_face_px_bands_match_the_metric_definitions(tmp_path) -> None:
    rows = _rows(4, ["template", "probe", "probe", "probe"])
    for row, px in zip(rows, [160, 50, 80, 200], strict=True):
        row["face_px"] = px
    ds = dataset_mod.load(_make(tmp_path, np.eye(4), rows))
    assert ds.manifest["face_px_band"].tolist() == [">=128px", "<64px", "64-96px", ">=128px"]
