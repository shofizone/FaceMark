"""Dataset loading and validation.

A dataset is a directory containing ``embeddings.npy``, ``manifest.csv``, and
``meta.json``. See ``ml-eval/data/README.md`` for the schema.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import numpy.typing as npt
import pandas as pd

REQUIRED_COLUMNS = frozenset(
    {"face_id", "student_id", "section_id", "role", "capture", "face_px", "lighting", "session_id"}
)

DEFAULT_STRATA = ("face_px_band", "lighting", "capture", "skin_tone", "apparent_gender", "age_band")

#: Face-size bands, per ``docs/metrics-definitions.md`` §4. The back-row proxy.
FACE_PX_BINS = (0, 64, 96, 128, np.inf)
FACE_PX_LABELS = ("<64px", "64-96px", "96-128px", ">=128px")


class DatasetError(ValueError):
    """Raised when a dataset is structurally invalid. Never silently repaired."""


@dataclass(frozen=True)
class Dataset:
    """A validated evaluation dataset. ``embeddings`` rows align with ``manifest`` rows."""

    embeddings: npt.NDArray[np.float32]
    manifest: pd.DataFrame
    meta: dict[str, Any]
    path: Path

    @property
    def model_version(self) -> str:
        return str(self.meta.get("model_version", "unknown"))

    @property
    def dim(self) -> int:
        return int(self.embeddings.shape[1])

    def strata_columns(self) -> list[str]:
        """Stratification columns actually present in this manifest."""
        return [c for c in DEFAULT_STRATA if c in self.manifest.columns]


def load(path: str | Path) -> Dataset:
    """Load and validate a dataset directory."""
    root = Path(path)
    emb_path, man_path, meta_path = (
        root / "embeddings.npy",
        root / "manifest.csv",
        root / "meta.json",
    )
    for p in (emb_path, man_path):
        if not p.exists():
            raise DatasetError(f"missing {p.name} in {root}")

    embeddings = np.load(emb_path).astype(np.float32)
    manifest = pd.read_csv(man_path)
    meta: dict[str, Any] = json.loads(meta_path.read_text()) if meta_path.exists() else {}

    _validate(embeddings, manifest, root)
    manifest = _derive_columns(manifest)
    embeddings = l2_normalise(embeddings)
    return Dataset(embeddings=embeddings, manifest=manifest, meta=meta, path=root)


def _validate(embeddings: npt.NDArray[np.float32], manifest: pd.DataFrame, root: Path) -> None:
    if embeddings.ndim != 2:
        raise DatasetError(f"embeddings must be 2-D, got shape {embeddings.shape}")
    if len(manifest) != embeddings.shape[0]:
        raise DatasetError(
            f"manifest has {len(manifest)} rows but embeddings has {embeddings.shape[0]} "
            f"in {root} — row alignment is positional and must be exact"
        )
    missing = REQUIRED_COLUMNS - set(manifest.columns)
    if missing:
        raise DatasetError(f"manifest missing required columns: {sorted(missing)}")
    if manifest["face_id"].duplicated().any():
        raise DatasetError("face_id must be unique")

    bad_roles = set(manifest["role"].unique()) - {"template", "probe"}
    if bad_roles:
        raise DatasetError(f"role must be 'template' or 'probe', found {sorted(bad_roles)}")

    if not (manifest["role"] == "template").any():
        raise DatasetError("dataset contains no gallery templates")
    if not (manifest["role"] == "probe").any():
        raise DatasetError("dataset contains no probes")


def _derive_columns(manifest: pd.DataFrame) -> pd.DataFrame:
    out = manifest.copy()
    out["face_px_band"] = pd.cut(
        out["face_px"], bins=list(FACE_PX_BINS), labels=list(FACE_PX_LABELS), right=False
    ).astype(str)
    # Faces present in group shots but not on any roster — the ADR-0010 sink population.
    out["is_enrolled_subject"] = ~out["student_id"].astype(str).str.startswith("UNKNOWN")
    return out


def l2_normalise(x: npt.NDArray[np.float32]) -> npt.NDArray[np.float32]:
    """L2-normalise rows so that dot product is cosine similarity.

    Applied on load regardless of what the producer claims, because a silently
    unnormalised gallery produces plausible-looking but wrong similarity scores.
    """
    norms = np.linalg.norm(x, axis=1, keepdims=True)
    norms[norms == 0] = 1.0  # a zero vector stays zero rather than becoming NaN
    normalised: npt.NDArray[np.float32] = (x / norms).astype(np.float32)
    return normalised
