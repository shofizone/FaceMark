"""Core biometric metrics.

Every definition here matches ``docs/metrics-definitions.md``. If you change the
behaviour of a function in this module, you are changing what a project-wide accuracy
number means — update that document in the same commit.

All metrics operate on **trials** (one probe face vs. one gallery student, scored as
the max similarity over that student's templates), never on raw comparisons.
"""

from __future__ import annotations

import numpy as np
import numpy.typing as npt

FloatArray = npt.NDArray[np.float64]


def far_at(impostor: FloatArray, threshold: float) -> float:
    """False accept rate: fraction of impostor trials scoring at or above ``threshold``."""
    if impostor.size == 0:
        return 0.0
    return float(np.count_nonzero(impostor >= threshold) / impostor.size)


def tar_at(genuine: FloatArray, threshold: float) -> float:
    """True accept rate: fraction of genuine trials scoring at or above ``threshold``."""
    if genuine.size == 0:
        return 0.0
    return float(np.count_nonzero(genuine >= threshold) / genuine.size)


def roc_curve(
    genuine: FloatArray, impostor: FloatArray
) -> tuple[FloatArray, FloatArray, FloatArray]:
    """Return ``(thresholds, far, tar)`` evaluated at every distinct score, descending.

    Descending order means FAR and TAR are both non-decreasing along the arrays, which
    is what the threshold searches below rely on.
    """
    thresholds = np.unique(np.concatenate([genuine, impostor]))[::-1].astype(np.float64)
    g = np.sort(genuine)
    i = np.sort(impostor)
    # count(x >= t) == n - searchsorted(ascending, t, side="left")
    tar = 1.0 - np.searchsorted(g, thresholds, side="left") / max(g.size, 1)
    far = 1.0 - np.searchsorted(i, thresholds, side="left") / max(i.size, 1)
    return thresholds, far.astype(np.float64), tar.astype(np.float64)


def threshold_at_far(impostor: FloatArray, target_far: float) -> float:
    """Smallest threshold whose FAR is at or below ``target_far``.

    Ties are handled conservatively: the returned threshold sits strictly above the
    k-th highest impostor score, so the realised FAR never exceeds the target even when
    many impostor trials share a score.
    """
    n = impostor.size
    if n == 0:
        return float("-inf")
    k = int(np.floor(target_far * n))
    if k >= n:
        return float("-inf")
    descending = np.sort(impostor)[::-1]
    return float(np.nextafter(descending[k], np.inf))


def threshold_at_tar(genuine: FloatArray, target_tar: float) -> float:
    """Largest threshold whose TAR is at or above ``target_tar``.

    Used for ``T_reject``: below this score a genuine match is so unlikely that showing
    the candidate to the teacher wastes their attention.
    """
    n = genuine.size
    if n == 0:
        return float("-inf")
    k = int(np.floor((1.0 - target_tar) * n))
    ascending = np.sort(genuine)
    if k >= n:
        return float(np.nextafter(ascending[-1], np.inf))
    return float(ascending[k])


def tar_at_far(genuine: FloatArray, impostor: FloatArray, target_far: float) -> tuple[float, float]:
    """Return ``(tar, threshold)`` — the headline accuracy number.

    ``TAR@FAR=0.1%`` in any FaceMark report means this function with
    ``target_far=0.001`` over section-scoped trials.
    """
    threshold = threshold_at_far(impostor, target_far)
    return tar_at(genuine, threshold), threshold


def equal_error_rate(genuine: FloatArray, impostor: FloatArray) -> tuple[float, float]:
    """Return ``(eer, threshold)`` at the point where FAR and FRR are closest.

    Reported for comparability with the literature. It is *not* an operating point —
    FaceMark never runs at EER, because the cost of a false accept and a false reject
    are wildly different here.
    """
    if genuine.size == 0 or impostor.size == 0:
        return float("nan"), float("nan")
    thresholds, far, tar = roc_curve(genuine, impostor)
    frr = 1.0 - tar
    idx = int(np.argmin(np.abs(far - frr)))
    return float((far[idx] + frr[idx]) / 2.0), float(thresholds[idx])


def bootstrap_threshold_at_far(
    impostor: FloatArray,
    impostor_subject: npt.NDArray[np.int64],
    target_far: float,
    *,
    resamples: int = 1000,
    upper_quantile: float = 0.95,
    seed: int = 0,
) -> tuple[float, tuple[float, float]]:
    """Bootstrap ``threshold_at_far`` by resampling **subjects**, not trials.

    Trials sharing a probe subject are not independent — the same face contributes many
    impostor trials, and a subject the model finds hard contributes uniformly high
    scores. Resampling trials would badly understate the uncertainty, which is exactly
    how a threshold that looks safe on the validation split fails in production.

    Returns ``(recommended_threshold, (ci_low, ci_high))`` where the recommendation is
    the ``upper_quantile`` of the bootstrap distribution: conservative enough that FAR
    stays within target across most plausible resamples of the population.
    """
    rng = np.random.default_rng(seed)
    subjects = np.unique(impostor_subject)
    if subjects.size == 0:
        return float("-inf"), (float("-inf"), float("-inf"))

    by_subject = {int(s): impostor[impostor_subject == s] for s in subjects}
    draws = np.empty(resamples, dtype=np.float64)
    for r in range(resamples):
        picked = rng.choice(subjects, size=subjects.size, replace=True)
        pooled = np.concatenate([by_subject[int(s)] for s in picked])
        draws[r] = threshold_at_far(pooled, target_far)

    finite = draws[np.isfinite(draws)]
    if finite.size == 0:
        return float("-inf"), (float("-inf"), float("-inf"))
    return (
        float(np.quantile(finite, upper_quantile)),
        (float(np.quantile(finite, 0.025)), float(np.quantile(finite, 0.975))),
    )
