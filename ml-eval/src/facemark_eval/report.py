"""Markdown report generation.

The report is the artifact attached to the release PR. It has to be readable by someone
who is not an ML engineer — a reviewer deciding whether to approve a threshold change,
or an institution asking what the accuracy claim actually means.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .dataset import Dataset
from .gates import GateConfig, GateResult, all_passed
from .metrics import equal_error_rate
from .session import SessionProjection
from .strata import StratumResult
from .thresholds import Recommendation
from .trials import TrialSet


@dataclass(frozen=True)
class Report:
    text: str
    passed: bool


def render(
    *,
    dataset: Dataset,
    trials: TrialSet,
    tar: float,
    tar_threshold: float,
    recommendation: Recommendation,
    projection: SessionProjection,
    strata: list[StratumResult],
    gates: list[GateResult],
    config: GateConfig,
    generated_at: str,
) -> Report:
    eer, eer_threshold = equal_error_rate(trials.genuine, trials.impostor)
    passed = all_passed(gates)

    lines: list[str] = [
        "# FaceMark Evaluation Report",
        "",
        f"**Result:** {'✅ ALL GATES PASS' if passed else '❌ GATE FAILURE — DO NOT SHIP'}",
        f"**Profile:** `{config.name}`",
        f"**Model version:** `{dataset.model_version}` ({dataset.dim}-d)",
        f"**Dataset:** `{dataset.path}`",
        f"**Generated:** {generated_at}",
        "",
        "Metric definitions: [`docs/metrics-definitions.md`](../../docs/metrics-definitions.md).",
        "All figures are over **section-scoped trials** with max-over-templates scoring.",
        "",
        "## Gates",
        "",
        "| | Gate | Detail |",
        "|---|---|---|",
    ]
    lines += [f"| {'✅' if g.passed else '❌'} | {g.name} | {g.detail} |" for g in gates]

    lines += [
        "",
        "## Headline",
        "",
        "| Metric | Value |",
        "|---|---|",
        f"| TAR @ FAR = 0.1% | **{tar:.2%}** (threshold {tar_threshold:.4f}) |",
        f"| EER | {eer:.2%} (threshold {eer_threshold:.4f}) |",
        f"| Subjects | {trials.n_subjects()} |",
        f"| Genuine trials | {trials.genuine.size:,} |",
        f"| Impostor trials | {trials.impostor.size:,} |",
        f"| Mean gallery size | {projection.mean_gallery_size:.1f} students |",
        "",
        "## Recommended thresholds",
        "",
        "Ship these as server config keyed by model version. Never hardcode them in the",
        "client, never hand-tune them "
        "([ADR-0002](../../docs/adr/0002-dual-threshold-decisions.md)).",
        "",
        "```json",
        "{",
        f'  "model_version": "{dataset.model_version}",',
        f'  "t_accept": {recommendation.t_accept:.6f},',
        f'  "t_reject": {recommendation.t_reject:.6f},',
        f'  "sink_score": {recommendation.sink_score:.6f}',
        "}",
        "```",
        "",
        f"`T_accept` is the **{95}th percentile** of a 1000-resample bootstrap over subjects, ",
        f"not the point estimate ({recommendation.point_estimate_t_accept:.4f}). "
        f"95% CI: {recommendation.ci95[0]:.4f}–{recommendation.ci95[1]:.4f}.",
        "",
        f"Realised at `T_accept`: FAR {recommendation.realised_far:.4%}, "
        f"TAR {recommendation.realised_tar:.2%}. Uncertain band width "
        f"{recommendation.band_width:.4f}.",
        "",
    ]

    if recommendation.provisional:
        lines += [
            f"> ⚠️ **Provisional.** {recommendation.n_subjects} subjects is below the 30 "
            "required for a shippable threshold recommendation.",
            "",
        ]
    lines += [f"> ⚠️ {note}" for note in recommendation.notes]
    if recommendation.notes:
        lines.append("")

    lines += [
        f"## What a {projection.class_size}-student session looks like",
        "",
        "The number an institution should be shown is not FAR — it is this table.",
        "",
        "| Per session | Faces |",
        "|---|---|",
        f"| Correctly auto-matched | {projection.correct_accepts:.1f} |",
        f"| Routed to teacher review (uncertain) | {projection.uncertain_faces:.1f} |",
        f"| Not recognised (unknown) | {projection.unknown_faces:.1f} |",
        f"| **Silent false accepts** | **{projection.silent_false_accepts:.3f}** |",
        f"| Genuine matches missed | {projection.missed_genuine:.1f} |",
        "",
        f"Naive per-trial extrapolation (`n × (n−1) × FAR`) would predict "
        f"{projection.naive_false_accepts:.2f} false accepts per session. The gap between "
        f"that and {projection.silent_false_accepts:.3f} is the work the uncertain band is "
        "doing — narrowing the band to save teacher taps spends that safety margin.",
        "",
        f"Simulated from {projection.n_faces_simulated:,} probe faces, greedy argmax per",
        "face (individual-scan behaviour, which upper-bounds group-mode error).",
        "",
        "## Stratified accuracy",
        "",
        f"Fairness gate: no measurable stratum more than {config.max_stratum_deficit_pp}pp",
        "below aggregate. Under-sampled strata fail as **unmeasured** — they do not pass.",
        "",
    ]

    for column in dict.fromkeys(s.column for s in strata):
        lines += [
            f"### `{column}`",
            "",
            "| Value | TAR@FAR=0.1% | Δ vs aggregate | Genuine trials | Subjects |",
            "|---|---|---|---|---|",
        ]
        for s in (r for r in strata if r.column == column):
            if s.under_sampled:
                lines.append(
                    f"| {s.value} | ⚠️ unmeasured | — | {s.n_genuine} (< 30) | {s.n_subjects} |"
                )
            elif np.isnan(s.tar_at_far):
                lines.append(f"| {s.value} | ⚠️ no impostors | — | {s.n_genuine} | {s.n_subjects} |")
            else:
                flag = " ❌" if s.delta_pp < -config.max_stratum_deficit_pp else ""
                lines.append(
                    f"| {s.value} | {s.tar_at_far:.2%} | {s.delta_pp:+.2f}pp{flag} "
                    f"| {s.n_genuine:,} | {s.n_subjects} |"
                )
        lines.append("")

    lines += [
        "---",
        "",
        "*Generated by `facemark-eval`. Attach this report to the release PR "
        "([`CLAUDE.md`](../../CLAUDE.md) rule 9).*",
    ]
    return Report(text="\n".join(lines) + "\n", passed=passed)
