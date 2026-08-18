"""Stratified evaluation.

Aggregate accuracy hides the failures that matter. A model at 99.2% aggregate TAR can
be at 94% for one demographic stratum or for faces under 64 pixels — and it is exactly
those two strata that decide whether this product is fair and whether the back row of a
classroom works.

The fairness gate in ``docs/metrics-definitions.md`` §4 is enforced here: a stratum with
too few samples to judge **fails as unmeasured**, never passes silently.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

from .metrics import tar_at_far
from .trials import TrialSet

#: Below this many genuine trials a stratum's TAR is noise, not a measurement.
MIN_GENUINE_TRIALS = 30


@dataclass(frozen=True)
class StratumResult:
    column: str
    value: str
    n_genuine: int
    n_impostor: int
    n_subjects: int
    tar_at_far: float
    delta_pp: float
    """Percentage points below the aggregate TAR. Negative means worse than aggregate."""
    under_sampled: bool

    @property
    def measurable(self) -> bool:
        return not self.under_sampled


def evaluate(
    trials: TrialSet,
    manifest: pd.DataFrame,
    columns: list[str],
    *,
    target_far: float = 0.001,
) -> list[StratumResult]:
    """Compute TAR@FAR for every value of every stratification column.

    The impostor distribution is taken from the stratum's own trials, so each stratum
    gets its own threshold. This measures "how well does the model work *for this
    group*", which is the fairness question — not "how does this group score against a
    threshold tuned for everyone else".
    """
    aggregate_tar, _ = tar_at_far(trials.genuine, trials.impostor, target_far)
    results: list[StratumResult] = []

    for column in columns:
        if column not in manifest.columns:
            continue
        values = manifest.loc[trials.probe_row, column].astype(str).to_numpy()
        for value in sorted(pd.unique(values)):
            subset = trials.select(values == value)
            n_genuine = int(subset.genuine.size)
            under_sampled = n_genuine < MIN_GENUINE_TRIALS
            tar = (
                float("nan")
                if under_sampled or subset.impostor.size == 0
                else tar_at_far(subset.genuine, subset.impostor, target_far)[0]
            )
            results.append(
                StratumResult(
                    column=column,
                    value=value,
                    n_genuine=n_genuine,
                    n_impostor=int(subset.impostor.size),
                    n_subjects=subset.n_subjects(),
                    tar_at_far=tar,
                    delta_pp=(float("nan") if np.isnan(tar) else (tar - aggregate_tar) * 100.0),
                    under_sampled=under_sampled,
                )
            )
    return results


def worst_measurable(results: list[StratumResult]) -> StratumResult | None:
    """The measurable stratum furthest below aggregate — the one that decides the gate."""
    measurable = [r for r in results if r.measurable and not np.isnan(r.delta_pp)]
    return min(measurable, key=lambda r: r.delta_pp) if measurable else None
