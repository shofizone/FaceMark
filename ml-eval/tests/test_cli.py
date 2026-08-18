from __future__ import annotations

from pathlib import Path

from facemark_eval import cli


def test_synth_then_run_produces_a_report(tmp_path: Path) -> None:
    ds = tmp_path / "ds"
    out = tmp_path / "report.md"

    assert cli.main(["synth", "--out", str(ds), "--students", "40", "--seed", "3"]) == 0
    assert (ds / "embeddings.npy").exists()
    assert (ds / "manifest.csv").exists()

    exit_code = cli.main(
        ["run", "--dataset", str(ds), "--out", str(out), "--resamples", "50", "--profile", "phase0"]
    )
    assert exit_code in (0, 1), "a gate result, not a crash"

    text = out.read_text()
    assert "# FaceMark Evaluation Report" in text
    assert "TAR @ FAR = 0.1%" in text
    assert "Recommended thresholds" in text
    assert "student session looks like" in text
    assert "Stratified accuracy" in text


def test_run_exit_code_tracks_gate_failure(tmp_path: Path) -> None:
    """CI gates a merge on this exit code, so it has to mean what it says."""
    ds = tmp_path / "ds"
    out = tmp_path / "report.md"
    cli.main(["synth", "--out", str(ds), "--students", "40", "--seed", "3"])

    exit_code = cli.main(
        ["run", "--dataset", str(ds), "--out", str(out), "--resamples", "50", "--profile", "ship"]
    )
    failed_marker = "GATE FAILURE" in out.read_text()
    assert (exit_code == 1) == failed_marker


def test_report_names_the_model_version(tmp_path: Path) -> None:
    ds = tmp_path / "ds"
    out = tmp_path / "report.md"
    cli.main(["synth", "--out", str(ds), "--students", "40", "--seed", "5"])
    cli.main(["run", "--dataset", str(ds), "--out", str(out), "--resamples", "20"])
    assert "synthetic-v1-seed5" in out.read_text()
