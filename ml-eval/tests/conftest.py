from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest

from facemark_eval import dataset as dataset_mod
from facemark_eval import synth, trials


@pytest.fixture(scope="session")
def synthetic_dir(tmp_path_factory: pytest.TempPathFactory) -> Path:
    out = tmp_path_factory.mktemp("synthetic")
    return synth.generate(out / "ds", students=40, sections=2, seed=11)


@pytest.fixture(scope="session")
def synthetic_dataset(synthetic_dir: Path) -> dataset_mod.Dataset:
    return dataset_mod.load(synthetic_dir)


@pytest.fixture(scope="session")
def synthetic_trials(
    synthetic_dataset: dataset_mod.Dataset,
) -> tuple[trials.TrialSet, list[trials.SectionScores]]:
    return trials.build(synthetic_dataset)


@pytest.fixture
def separated_scores() -> tuple[np.ndarray, np.ndarray]:
    """Cleanly separated genuine/impostor distributions with known overlap."""
    rng = np.random.default_rng(3)
    genuine = np.clip(rng.normal(0.75, 0.06, 2000), -1, 1)
    impostor = np.clip(rng.normal(0.25, 0.08, 20000), -1, 1)
    return genuine, impostor
