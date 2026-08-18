"""Release gates.

This module is the reason the harness exists. No embedding model, anti-spoof model, or
threshold value ships unless every gate here passes on the institution validation set.
CI calls ``facemark-eval run --profile ship`` and fails the build on a red gate.

Two profiles:

* ``phase0`` — the go/no-go feasibility bar for the validation study
* ``ship``  — the production bar (see ``docs/metrics-definitions.md``)

The phase0 bar is deliberately lower than the ship bar, but phase0 additionally
requires the *projected* number to clear the ship bar — otherwise a GO decision would
be meaningless, because the model could never subsequently ship.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .session import SessionProjection
from .strata import StratumResult, worst_measurable
from .thresholds import Recommendation


@dataclass(frozen=True)
class GateConfig:
    name: str
    min_tar_at_far: float
    max_stratum_deficit_pp: float
    max_silent_false_accepts_per_session: float
    require_group_stratum: bool
    allow_provisional_threshold: bool
    require_uncertain_band: bool


PHASE0 = GateConfig(
    name="phase0",
    min_tar_at_far=0.98,
    max_stratum_deficit_pp=1.5,
    max_silent_false_accepts_per_session=0.1,
    require_group_stratum=True,
    allow_provisional_threshold=True,
    # Feasibility data is small and often easy; an empty band here is informative,
    # not disqualifying.
    require_uncertain_band=False,
)

SHIP = GateConfig(
    name="ship",
    min_tar_at_far=0.99,
    max_stratum_deficit_pp=1.5,
    max_silent_false_accepts_per_session=0.1,
    require_group_stratum=True,
    allow_provisional_threshold=False,
    # ADR-0002 is a non-negotiable. Shipping with no uncertain band means shipping
    # with the human-review safety net switched off.
    require_uncertain_band=True,
)

PROFILES = {"phase0": PHASE0, "ship": SHIP}


@dataclass(frozen=True)
class GateResult:
    name: str
    passed: bool
    detail: str

    @property
    def marker(self) -> str:
        return "PASS" if self.passed else "FAIL"


def evaluate(
    config: GateConfig,
    *,
    tar: float,
    strata: list[StratumResult],
    projection: SessionProjection,
    recommendation: Recommendation,
) -> list[GateResult]:
    """Evaluate every gate. Returns results in report order; caller decides exit code."""
    results = [
        _gate_accuracy(config, tar),
        _gate_fairness(config, strata),
        _gate_session_errors(config, projection),
        _gate_group_stratum(config, strata),
        _gate_threshold_confidence(config, recommendation),
    ]
    if config.name == "phase0":
        results.append(_gate_phase0_projects_to_ship(tar))
    return results


def all_passed(results: list[GateResult]) -> bool:
    return all(r.passed for r in results)


def _gate_accuracy(config: GateConfig, tar: float) -> GateResult:
    ok = bool(tar >= config.min_tar_at_far)
    return GateResult(
        name=f"TAR@FAR=0.1% >= {config.min_tar_at_far:.0%}",
        passed=ok,
        detail=f"measured {tar:.2%}",
    )


def _gate_fairness(config: GateConfig, strata: list[StratumResult]) -> GateResult:
    unmeasured = [s for s in strata if s.under_sampled]
    worst = worst_measurable(strata)

    if worst is None:
        return GateResult(
            name=f"no stratum > {config.max_stratum_deficit_pp}pp below aggregate",
            passed=False,
            detail="no stratum had enough genuine trials to measure — unmeasured is not passed",
        )

    ok = bool(worst.delta_pp >= -config.max_stratum_deficit_pp)
    detail = (
        f"worst: {worst.column}={worst.value} at {worst.delta_pp:+.2f}pp ({worst.tar_at_far:.2%})"
    )
    if unmeasured:
        names = ", ".join(f"{s.column}={s.value}(n={s.n_genuine})" for s in unmeasured[:5])
        more = f" +{len(unmeasured) - 5} more" if len(unmeasured) > 5 else ""
        detail += (
            f"; {len(unmeasured)} strata under-sampled and therefore UNMEASURED: {names}{more}"
        )
        ok = False
    return GateResult(
        name=f"no stratum > {config.max_stratum_deficit_pp}pp below aggregate",
        passed=ok,
        detail=detail,
    )


def _gate_session_errors(config: GateConfig, projection: SessionProjection) -> GateResult:
    limit = config.max_silent_false_accepts_per_session
    ok = bool(projection.silent_false_accepts < limit)
    return GateResult(
        name=f"E[silent false accepts / {projection.class_size}-student session] < {limit}",
        passed=ok,
        detail=(
            f"{projection.silent_false_accepts:.3f} "
            f"(naive per-trial extrapolation would be {projection.naive_false_accepts:.2f}; "
            f"the uncertain band diverts {projection.uncertain_faces:.1f} faces to review)"
        ),
    )


def _gate_group_stratum(config: GateConfig, strata: list[StratumResult]) -> GateResult:
    """Small/blurred faces must be *explicitly reported*, pass or fail.

    The group-photo condition must be reported, not hit a specific
    number — the point is that nobody gets to average it away.
    """
    if not config.require_group_stratum:
        return GateResult(name="group-photo stratum reported", passed=True, detail="not required")
    bands = [s for s in strata if s.column == "face_px_band"]
    small = [s for s in bands if s.value in {"<64px", "64-96px"}]
    if not small:
        return GateResult(
            name="group-photo stratum reported",
            passed=False,
            detail="no small-face stratum present — the dataset does not cover back-row conditions",
        )

    reported = ", ".join(
        f"{s.value}: "
        + ("UNMEASURED" if np.isnan(s.tar_at_far) else f"{s.tar_at_far:.2%}")
        + f" (n={s.n_genuine})"
        for s in small
    )
    return GateResult(name="group-photo stratum reported", passed=True, detail=reported)


def _gate_threshold_confidence(config: GateConfig, rec: Recommendation) -> GateResult:
    if rec.provisional and not config.allow_provisional_threshold:
        return GateResult(
            name="threshold recommendation shippable",
            passed=False,
            detail=f"provisional: only {rec.n_subjects} subjects; 30 required",
        )
    detail = (
        f"T_accept={rec.t_accept:.4f} (95% CI {rec.ci95[0]:.4f}–{rec.ci95[1]:.4f}), "
        f"T_reject={rec.t_reject:.4f}, band={rec.band_width:.4f}"
    )
    if rec.band_width <= 0:
        detail += (
            " — EMPTY uncertain band: no face would ever be routed to teacher review, "
            "which switches off ADR-0002's safety net. Verify the validation set "
            "contains hard cases before accepting this"
        )
        return GateResult(
            name="threshold recommendation shippable",
            passed=not config.require_uncertain_band,
            detail=detail,
        )
    return GateResult(name="threshold recommendation shippable", passed=True, detail=detail)


def _gate_phase0_projects_to_ship(tar: float) -> GateResult:
    """A phase0 GO must be reachable to the ship bar.

    Passing the phase0 bar at 98.2% and only later discovering that the ship gate needs
    99% — with months of product built on top — is the failure this gate exists to
    prevent. If the measured TAR is between the two bars, the report must carry an
    explicit written argument for how the gap closes.
    """
    if tar >= SHIP.min_tar_at_far:
        return GateResult(
            name="Phase 0 GO is reachable to the ship bar",
            passed=True,
            detail=f"{tar:.2%} already clears the {SHIP.min_tar_at_far:.0%} ship bar",
        )
    return GateResult(
        name="Phase 0 GO is reachable to the ship bar",
        passed=False,
        detail=(
            f"{tar:.2%} clears the Phase 0 bar but not the {SHIP.min_tar_at_far:.0%} ship "
            "bar. A GO requires a written, quantified argument for how the gap closes "
            "(e.g. more templates per student, tighter capture quality gates). Attach it "
            "to the Phase 0 exit review — do not proceed on optimism."
        ),
    )
