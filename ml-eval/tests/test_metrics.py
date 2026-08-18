from __future__ import annotations

import numpy as np
import pytest

from facemark_eval import metrics


def test_far_and_tar_are_complementary_counts() -> None:
    scores = np.array([0.1, 0.2, 0.3, 0.4], dtype=np.float64)
    assert metrics.far_at(scores, 0.25) == pytest.approx(0.5)
    assert metrics.tar_at(scores, 0.25) == pytest.approx(0.5)
    assert metrics.far_at(scores, 0.3) == pytest.approx(0.5), "threshold is inclusive"


def test_empty_arrays_do_not_divide_by_zero() -> None:
    empty = np.array([], dtype=np.float64)
    assert metrics.far_at(empty, 0.5) == 0.0
    assert metrics.tar_at(empty, 0.5) == 0.0
    assert metrics.threshold_at_far(empty, 0.001) == float("-inf")


def test_threshold_at_far_never_exceeds_the_target() -> None:
    rng = np.random.default_rng(0)
    impostor = rng.normal(0.3, 0.1, 50_000)
    for target in (0.1, 0.01, 0.001, 0.0001):
        t = metrics.threshold_at_far(impostor, target)
        assert metrics.far_at(impostor, t) <= target


def test_threshold_at_far_is_conservative_under_heavy_ties() -> None:
    """Tied impostor scores must not sneak the realised FAR above target.

    A naive implementation picks the k-th score itself as the threshold; with 1000 tied
    scores that admits all of them at once.
    """
    impostor = np.concatenate([np.full(1000, 0.9), np.linspace(0.0, 0.5, 1000)])
    t = metrics.threshold_at_far(impostor, 0.001)
    assert metrics.far_at(impostor, t) <= 0.001
    assert t > 0.9


def test_threshold_at_far_of_one_admits_everything() -> None:
    impostor = np.array([0.1, 0.9], dtype=np.float64)
    assert metrics.threshold_at_far(impostor, 1.0) == float("-inf")


def test_threshold_at_tar_keeps_the_target_share_of_genuine() -> None:
    genuine = np.linspace(0.0, 1.0, 1000)
    t = metrics.threshold_at_tar(genuine, 0.995)
    assert metrics.tar_at(genuine, t) >= 0.995


def test_tar_at_far_on_separated_distributions(separated_scores) -> None:
    genuine, impostor = separated_scores
    tar, threshold = metrics.tar_at_far(genuine, impostor, 0.001)
    assert 0.9 < tar <= 1.0
    assert metrics.far_at(impostor, threshold) <= 0.001


def test_tar_is_monotonic_in_far_target(separated_scores) -> None:
    """A looser FAR budget can never buy less TAR."""
    genuine, impostor = separated_scores
    tars = [metrics.tar_at_far(genuine, impostor, f)[0] for f in (0.0001, 0.001, 0.01, 0.1)]
    assert tars == sorted(tars)


def test_roc_curve_is_monotonic(separated_scores) -> None:
    genuine, impostor = separated_scores
    thresholds, far, tar = metrics.roc_curve(genuine, impostor)
    assert np.all(np.diff(thresholds) <= 0), "thresholds descend"
    assert np.all(np.diff(far) >= -1e-12), "FAR non-decreasing as threshold descends"
    assert np.all(np.diff(tar) >= -1e-12), "TAR non-decreasing as threshold descends"


def test_eer_is_where_far_meets_frr(separated_scores) -> None:
    genuine, impostor = separated_scores
    eer, threshold = metrics.equal_error_rate(genuine, impostor)
    far = metrics.far_at(impostor, threshold)
    frr = 1.0 - metrics.tar_at(genuine, threshold)
    assert abs(far - frr) < 0.01
    assert eer == pytest.approx((far + frr) / 2, abs=0.01)


def test_bootstrap_resamples_subjects_not_trials() -> None:
    """One pathological subject must move the recommended threshold.

    If the bootstrap resampled trials instead of subjects, a single hard subject's
    high-scoring impostor trials would be diluted across resamples and the recommended
    threshold would barely move — understating the risk.
    """
    rng = np.random.default_rng(5)
    normal = rng.normal(0.2, 0.05, 4000)
    normal_subjects = np.repeat(np.arange(40, dtype=np.int64), 100)

    hard = rng.normal(0.7, 0.05, 100)
    with_hard = np.concatenate([normal, hard])
    with_hard_subjects = np.concatenate([normal_subjects, np.full(100, 999, dtype=np.int64)])

    baseline, _ = metrics.bootstrap_threshold_at_far(
        normal, normal_subjects, 0.001, resamples=200, seed=1
    )
    contaminated, _ = metrics.bootstrap_threshold_at_far(
        with_hard, with_hard_subjects, 0.001, resamples=200, seed=1
    )
    assert contaminated > baseline


def test_bootstrap_upper_bound_is_at_least_the_point_estimate() -> None:
    rng = np.random.default_rng(9)
    impostor = rng.normal(0.3, 0.1, 3000)
    subjects = np.repeat(np.arange(30, dtype=np.int64), 100)

    point = metrics.threshold_at_far(impostor, 0.001)
    recommended, (lo, hi) = metrics.bootstrap_threshold_at_far(
        impostor, subjects, 0.001, resamples=300, seed=2
    )
    assert lo <= hi
    assert recommended >= point - 0.05, (
        "the 95th percentile should not sit below the point estimate"
    )
