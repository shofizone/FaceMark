"""FaceMark evaluation harness.

The gate for every model and threshold change in this project, for as long as it runs.
No model ships on a benchmark paper number — it ships on a report from this package,
computed on the institution's own validation data.

See ``docs/metrics-definitions.md`` for what every number means.
"""

from __future__ import annotations

__version__ = "0.1.0"

__all__ = [
    "assignment",
    "dataset",
    "gates",
    "metrics",
    "report",
    "session",
    "strata",
    "synth",
    "thresholds",
    "trials",
]
