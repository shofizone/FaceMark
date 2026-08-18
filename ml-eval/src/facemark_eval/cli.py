"""Command-line entry point.

    facemark-eval run   --dataset data/pilot-2026-09 --profile ship --out reports/r.md
    facemark-eval synth --out data/synthetic --students 50

``run`` exits non-zero on any gate failure, so CI can gate a merge on it directly.
"""

from __future__ import annotations

import argparse
import sys
from datetime import UTC, datetime
from pathlib import Path

from . import dataset as dataset_mod
from . import gates, report, session, strata, synth, thresholds, trials


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="facemark-eval", description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    run = sub.add_parser("run", help="evaluate a dataset and write a report")
    run.add_argument("--dataset", required=True, type=Path)
    run.add_argument("--out", type=Path, help="report path (default: stdout)")
    run.add_argument("--profile", choices=sorted(gates.PROFILES), default="phase0")
    run.add_argument("--class-size", type=int, default=session.DEFAULT_CLASS_SIZE)
    run.add_argument("--target-far", type=float, default=thresholds.TARGET_FAR)
    run.add_argument("--resamples", type=int, default=1000)
    run.add_argument("--seed", type=int, default=0)
    run.add_argument(
        "--strata", nargs="*", help="stratification columns (default: those present in manifest)"
    )

    gen = sub.add_parser("synth", help="generate a synthetic dataset (no real faces)")
    gen.add_argument("--out", required=True, type=Path)
    gen.add_argument("--students", type=int, default=50)
    gen.add_argument("--sections", type=int, default=2)
    gen.add_argument("--seed", type=int, default=7)

    args = parser.parse_args(argv)
    if args.command == "synth":
        return _cmd_synth(args)
    return _cmd_run(args)


def _cmd_synth(args: argparse.Namespace) -> int:
    out = synth.generate(args.out, students=args.students, sections=args.sections, seed=args.seed)
    print(f"synthetic dataset written to {out}")
    print("NOTE: Gaussian vectors, not faces. Accuracy figures describe the generator.")
    return 0


def _cmd_run(args: argparse.Namespace) -> int:
    ds = dataset_mod.load(args.dataset)
    trial_set, per_section = trials.build(ds)

    tar, tar_threshold = thresholds.headline(trial_set, args.target_far)
    recommendation = thresholds.recommend(
        trial_set, target_far=args.target_far, resamples=args.resamples, seed=args.seed
    )
    projection = session.project(
        trial_set,
        per_section,
        recommendation.t_accept,
        recommendation.t_reject,
        class_size=args.class_size,
    )
    stratum_results = strata.evaluate(
        trial_set,
        ds.manifest,
        args.strata or ds.strata_columns(),
        target_far=args.target_far,
    )
    config = gates.PROFILES[args.profile]
    gate_results = gates.evaluate(
        config,
        tar=tar,
        strata=stratum_results,
        projection=projection,
        recommendation=recommendation,
    )

    rendered = report.render(
        dataset=ds,
        trials=trial_set,
        tar=tar,
        tar_threshold=tar_threshold,
        recommendation=recommendation,
        projection=projection,
        strata=stratum_results,
        gates=gate_results,
        config=config,
        generated_at=datetime.now(UTC).isoformat(timespec="seconds"),
    )

    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(rendered.text)
    else:
        print(rendered.text)

    for gate in gate_results:
        print(f"[{gate.marker}] {gate.name} — {gate.detail}", file=sys.stderr)

    return 0 if rendered.passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
