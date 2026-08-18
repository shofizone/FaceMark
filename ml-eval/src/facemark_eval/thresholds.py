"""Threshold recommendation.

Produces the ``T_accept`` / ``T_reject`` pair that ships as server config
([ADR-0002](../../../docs/adr/0002-dual-threshold-decisions.md)). Thresholds are never
hand-tuned and never hardcoded in client code — they come from here, keyed by model
version.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from .metrics import (
    bootstrap_threshold_at_far,
    far_at,
    tar_at,
    tar_at_far,
    threshold_at_far,
    threshold_at_tar,
)
from .trials import TrialSet

#: Below 30 subjects a threshold recommendation is statistically meaningless.
MIN_SUBJECTS_FOR_SHIPPABLE = 30

TARGET_FAR = 0.001  # 0.1% per trial
TARGET_TAR_FOR_REJECT = 0.995


@dataclass(frozen=True)
class Recommendation:
    t_accept: float
    t_reject: float
    sink_score: float
    target_far: float
    realised_far: float
    realised_tar: float
    point_estimate_t_accept: float
    ci95: tuple[float, float]
    n_subjects: int
    provisional: bool
    notes: list[str] = field(default_factory=list)

    @property
    def band_width(self) -> float:
        return self.t_accept - self.t_reject


def recommend(
    trials: TrialSet,
    *,
    target_far: float = TARGET_FAR,
    target_tar_for_reject: float = TARGET_TAR_FOR_REJECT,
    resamples: int = 1000,
    seed: int = 0,
) -> Recommendation:
    """Recommend ``T_accept`` and ``T_reject`` with bootstrap uncertainty.

    ``T_accept`` uses the *upper* bound of the bootstrap distribution rather than the
    point estimate. A point estimate ships a threshold that is right on average and too
    low half the time; the upper bound is what stops a lucky validation split from
    producing a threshold that fails in production.
    """
    notes: list[str] = []

    point = threshold_at_far(trials.impostor, target_far)
    t_accept, ci95 = bootstrap_threshold_at_far(
        trials.impostor,
        trials.impostor_subject,
        target_far,
        resamples=resamples,
        seed=seed,
    )
    t_reject = threshold_at_tar(trials.genuine, target_tar_for_reject)

    if t_reject >= t_accept:
        # Not an error — it means even the weakest genuine scores clear the impostor
        # tail, so there is nothing for a gray zone to catch. Worth flagging loudly all
        # the same: an empty band deactivates ADR-0002's safety net, and on a validation
        # set it is more often a sign of an over-easy split than of a great model.
        notes.append(
            f"empty uncertain band: T_reject ({t_reject:.4f}) >= T_accept "
            f"({t_accept:.4f}). The genuine and impostor distributions are separated "
            "well enough that no gray zone exists at this FAR target. T_reject is "
            "clamped to T_accept, so every face is either auto-accepted or unknown and "
            "no face is routed to teacher review. Before shipping this, confirm the "
            "validation set actually contains hard cases — small faces, poor lighting, "
            "cross-session probes, lookalikes — because an easy split produces exactly "
            "this result."
        )
        t_reject = t_accept

    if trials.n_subjects() < MIN_SUBJECTS_FOR_SHIPPABLE:
        notes.append(
            f"provisional: {trials.n_subjects()} subjects < {MIN_SUBJECTS_FOR_SHIPPABLE} "
            "required. Not shippable."
        )

    return Recommendation(
        t_accept=t_accept,
        t_reject=t_reject,
        # ADR-0010: a face whose best score cannot clear T_reject prefers the sink.
        sink_score=t_reject,
        target_far=target_far,
        realised_far=far_at(trials.impostor, t_accept),
        realised_tar=tar_at(trials.genuine, t_accept),
        point_estimate_t_accept=point,
        ci95=ci95,
        n_subjects=trials.n_subjects(),
        provisional=trials.n_subjects() < MIN_SUBJECTS_FOR_SHIPPABLE,
        notes=notes,
    )


def headline(trials: TrialSet, target_far: float = TARGET_FAR) -> tuple[float, float]:
    """``TAR@FAR`` at the point-estimate threshold — the literature-comparable number."""
    return tar_at_far(trials.genuine, trials.impostor, target_far)
