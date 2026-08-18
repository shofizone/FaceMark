from __future__ import annotations

import numpy as np
import pytest

from facemark_eval import gates, session, strata, thresholds
from facemark_eval.strata import StratumResult


def test_recommendation_orders_the_thresholds(synthetic_trials) -> None:
    ts, _ = synthetic_trials
    rec = thresholds.recommend(ts, resamples=100, seed=0)
    assert rec.t_reject < rec.t_accept, "there must be an uncertain band"
    assert rec.band_width > 0
    assert rec.sink_score == rec.t_reject, "ADR-0010 derives the sink from T_reject"


def test_recommendation_realises_the_far_target(synthetic_trials) -> None:
    ts, _ = synthetic_trials
    rec = thresholds.recommend(ts, resamples=200, seed=0)
    assert rec.realised_far <= rec.target_far


def test_recommendation_is_provisional_below_thirty_subjects() -> None:
    rng = np.random.default_rng(4)
    from facemark_eval.trials import TrialSet

    n = 400
    subjects = np.repeat(np.arange(10, dtype=np.int64), n // 10)
    genuine_mask = np.zeros(n, dtype=bool)
    genuine_mask[::10] = True
    scores = np.where(genuine_mask, rng.normal(0.8, 0.05, n), rng.normal(0.2, 0.05, n))

    ts = TrialSet(
        score=scores,
        is_genuine=genuine_mask,
        probe_row=np.arange(n, dtype=np.int64),
        probe_subject=subjects,
        gallery_student=np.array(["x"] * n, dtype=object),
        section=np.array(["SEC-01"] * n, dtype=object),
    )
    rec = thresholds.recommend(ts, resamples=50, seed=0)
    assert rec.provisional
    assert any("provisional" in n for n in rec.notes)


def _trial_set(scores: np.ndarray, genuine_mask: np.ndarray, n_subjects: int = 40):
    from facemark_eval.trials import TrialSet

    n = scores.size
    return TrialSet(
        score=scores,
        is_genuine=genuine_mask,
        probe_row=np.arange(n, dtype=np.int64),
        probe_subject=np.repeat(np.arange(n_subjects, dtype=np.int64), n // n_subjects),
        gallery_student=np.array(["x"] * n, dtype=object),
        section=np.array(["SEC-01"] * n, dtype=object),
    )


def test_an_empty_uncertain_band_is_flagged_not_silently_accepted() -> None:
    """Separation so clean that no gray zone exists deactivates ADR-0002's safety net.

    That is worth a loud note rather than a quiet pass, because on a validation set it
    usually means the split was too easy, not that the model is flawless.
    """
    rng = np.random.default_rng(6)
    n = 4000
    genuine_mask = np.zeros(n, dtype=bool)
    genuine_mask[::10] = True
    scores = np.where(genuine_mask, rng.normal(0.95, 0.005, n), rng.normal(0.05, 0.02, n))

    rec = thresholds.recommend(_trial_set(scores, genuine_mask), resamples=50, seed=0)

    assert rec.band_width == 0, "clamped, not left inverted"
    assert rec.t_reject == rec.t_accept
    assert any("empty uncertain band" in note for note in rec.notes)


def test_ship_profile_rejects_an_empty_uncertain_band() -> None:
    results = gates.evaluate(
        gates.SHIP,
        tar=0.999,
        strata=[_stratum("mst-2", 0.999, 0.0)],
        projection=_projection(0.0),
        recommendation=_recommendation(t_accept=0.7, t_reject=0.7),
    )
    gate = next(g for g in results if "shippable" in g.name)
    assert not gate.passed
    assert "EMPTY uncertain band" in gate.detail


def test_phase0_profile_tolerates_an_empty_uncertain_band() -> None:
    results = gates.evaluate(
        gates.PHASE0,
        tar=0.999,
        strata=[_stratum("mst-2", 0.999, 0.0)],
        projection=_projection(0.0),
        recommendation=_recommendation(t_accept=0.7, t_reject=0.7),
    )
    gate = next(g for g in results if "shippable" in g.name)
    assert gate.passed


def test_heavily_overlapping_distributions_fail_the_accuracy_gate() -> None:
    """The genuinely unusable case shows up as TAR collapsing, not as a band problem."""
    rng = np.random.default_rng(6)
    n = 4000
    genuine_mask = np.zeros(n, dtype=bool)
    genuine_mask[::10] = True
    scores = rng.normal(0.5, 0.1, n)  # genuine and impostor identically distributed

    ts = _trial_set(scores, genuine_mask)
    tar, _ = thresholds.headline(ts)
    assert tar < 0.1, "a model that cannot separate at all"

    results = gates.evaluate(
        gates.PHASE0,
        tar=tar,
        strata=[_stratum("mst-2", tar, 0.0)],
        projection=_projection(0.05),
        recommendation=thresholds.recommend(ts, resamples=50, seed=0),
    )
    assert not gates.all_passed(results)


def test_session_projection_beats_the_naive_extrapolation(synthetic_trials) -> None:
    """The whole point of metrics-definitions §3: the band absorbs most false accepts."""
    ts, per_section = synthetic_trials
    rec = thresholds.recommend(ts, resamples=100, seed=0)
    proj = session.project(ts, per_section, rec.t_accept, rec.t_reject, class_size=40)

    assert proj.class_size == 40
    assert proj.silent_false_accepts < proj.naive_false_accepts
    assert proj.n_faces_simulated > 0


def test_session_projection_scales_with_class_size(synthetic_trials) -> None:
    ts, per_section = synthetic_trials
    rec = thresholds.recommend(ts, resamples=50, seed=0)
    small = session.project(ts, per_section, rec.t_accept, rec.t_reject, class_size=20)
    large = session.project(ts, per_section, rec.t_accept, rec.t_reject, class_size=40)
    assert large.correct_accepts == pytest.approx(2 * small.correct_accepts)


def test_strata_flags_undersampled_groups_rather_than_scoring_them(
    synthetic_dataset, synthetic_trials
) -> None:
    ts, _ = synthetic_trials
    results = strata.evaluate(ts, synthetic_dataset.manifest, ["lighting", "skin_tone"])
    assert results
    for r in results:
        if r.under_sampled:
            assert np.isnan(r.tar_at_far), "an under-sampled stratum gets no score"
        else:
            assert 0.0 <= r.tar_at_far <= 1.0


def _stratum(value: str, tar: float, delta: float, n: int = 100, under: bool = False):
    return StratumResult(
        column="skin_tone",
        value=value,
        n_genuine=n,
        n_impostor=n * 10,
        n_subjects=10,
        tar_at_far=tar,
        delta_pp=delta,
        under_sampled=under,
    )


def _projection(silent: float):
    return session.SessionProjection(
        class_size=40,
        mean_gallery_size=40,
        n_faces_simulated=500,
        silent_false_accepts=silent,
        uncertain_faces=3.0,
        correct_accepts=36.0,
        unknown_faces=1.0,
        missed_genuine=1.0,
        naive_false_accepts=1.5,
    )


def _recommendation(
    provisional: bool = False,
    n_subjects: int = 50,
    t_accept: float = 0.7,
    t_reject: float = 0.4,
):
    return thresholds.Recommendation(
        t_accept=t_accept,
        t_reject=t_reject,
        sink_score=t_reject,
        target_far=0.001,
        realised_far=0.0008,
        realised_tar=0.99,
        point_estimate_t_accept=0.68,
        ci95=(0.66, 0.72),
        n_subjects=n_subjects,
        provisional=provisional,
    )


def test_undersampled_stratum_fails_the_fairness_gate_as_unmeasured() -> None:
    """'We couldn't measure it' must never read as 'it passed'."""
    results = gates.evaluate(
        gates.SHIP,
        tar=0.995,
        strata=[
            _stratum("mst-2", 0.995, 0.0),
            _stratum("mst-8", float("nan"), float("nan"), n=5, under=True),
        ],
        projection=_projection(0.05),
        recommendation=_recommendation(),
    )
    fairness = next(g for g in results if "below aggregate" in g.name)
    assert not fairness.passed
    assert "UNMEASURED" in fairness.detail


def test_fairness_gate_fails_on_a_deficient_stratum() -> None:
    results = gates.evaluate(
        gates.SHIP,
        tar=0.995,
        strata=[_stratum("mst-2", 0.995, 0.0), _stratum("mst-8", 0.96, -3.5)],
        projection=_projection(0.05),
        recommendation=_recommendation(),
    )
    fairness = next(g for g in results if "below aggregate" in g.name)
    assert not fairness.passed
    assert "mst-8" in fairness.detail


def test_session_error_gate_fails_above_the_limit() -> None:
    results = gates.evaluate(
        gates.SHIP,
        tar=0.995,
        strata=[_stratum("mst-2", 0.995, 0.0)],
        projection=_projection(0.4),
        recommendation=_recommendation(),
    )
    gate = next(g for g in results if "silent false accepts" in g.name)
    assert not gate.passed


def test_ship_profile_rejects_a_provisional_threshold() -> None:
    results = gates.evaluate(
        gates.SHIP,
        tar=0.995,
        strata=[_stratum("mst-2", 0.995, 0.0)],
        projection=_projection(0.05),
        recommendation=_recommendation(provisional=True, n_subjects=12),
    )
    gate = next(g for g in results if "shippable" in g.name)
    assert not gate.passed


def test_phase0_profile_allows_a_provisional_threshold() -> None:
    results = gates.evaluate(
        gates.PHASE0,
        tar=0.995,
        strata=[_stratum("mst-2", 0.995, 0.0)],
        projection=_projection(0.05),
        recommendation=_recommendation(provisional=True, n_subjects=12),
    )
    gate = next(g for g in results if "shippable" in g.name)
    assert gate.passed


def test_phase0_go_between_the_two_bars_is_flagged_not_waved_through() -> None:
    """98.2% clears the phase0 bar but can never clear the ship gate."""
    results = gates.evaluate(
        gates.PHASE0,
        tar=0.982,
        strata=[_stratum("mst-2", 0.982, 0.0)],
        projection=_projection(0.05),
        recommendation=_recommendation(),
    )
    accuracy = next(g for g in results if g.name.startswith("TAR@FAR"))
    reachable = next(g for g in results if "reachable" in g.name)

    assert accuracy.passed, "98.2% does clear the Phase 0 bar"
    assert not reachable.passed, "but a GO needs a written argument for closing the gap"
    assert not gates.all_passed(results)


def test_phase0_passes_cleanly_when_already_above_the_ship_bar() -> None:
    results = gates.evaluate(
        gates.PHASE0,
        tar=0.994,
        strata=[
            _stratum("mst-2", 0.994, 0.0),
            StratumResult("face_px_band", "<64px", 200, 2000, 20, 0.985, -0.9, False),
            StratumResult("face_px_band", "64-96px", 200, 2000, 20, 0.99, -0.4, False),
        ],
        projection=_projection(0.05),
        recommendation=_recommendation(),
    )
    assert gates.all_passed(results), [g for g in results if not g.passed]


def test_group_stratum_gate_fails_when_small_faces_are_absent() -> None:
    """A dataset with no back-row conditions cannot answer the Phase 0 question."""
    results = gates.evaluate(
        gates.SHIP,
        tar=0.995,
        strata=[_stratum("mst-2", 0.995, 0.0)],
        projection=_projection(0.05),
        recommendation=_recommendation(),
    )
    gate = next(g for g in results if "group-photo" in g.name)
    assert not gate.passed
