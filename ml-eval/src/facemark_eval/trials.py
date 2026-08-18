"""Trial construction — turning embeddings into the decisions the product actually makes.

A **trial** is one (probe face, gallery student) pair, scored as the *maximum* cosine
similarity across that student's active templates, and scoped to a single section.

Both of those choices mirror production (see ADR-0006, section-scoped galleries):
matching is per-section, and a student has multiple templates whose best match wins.
Evaluating any other way produces a number that does not describe this system.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import numpy.typing as npt
import pandas as pd

from .dataset import Dataset


@dataclass(frozen=True)
class TrialSet:
    """Flattened trials plus the indices needed to stratify and to resample by subject."""

    score: npt.NDArray[np.float64]
    is_genuine: npt.NDArray[np.bool_]
    probe_row: npt.NDArray[np.int64]  # index into Dataset.manifest
    probe_subject: npt.NDArray[np.int64]  # dense subject id, for bootstrap resampling
    gallery_student: npt.NDArray[np.object_]
    section: npt.NDArray[np.object_]

    def __len__(self) -> int:
        return int(self.score.size)

    @property
    def genuine(self) -> npt.NDArray[np.float64]:
        return self.score[self.is_genuine]

    @property
    def impostor(self) -> npt.NDArray[np.float64]:
        return self.score[~self.is_genuine]

    @property
    def impostor_subject(self) -> npt.NDArray[np.int64]:
        return self.probe_subject[~self.is_genuine]

    @property
    def genuine_subject(self) -> npt.NDArray[np.int64]:
        return self.probe_subject[self.is_genuine]

    def n_subjects(self) -> int:
        return int(np.unique(self.probe_subject).size)

    def select(self, mask: npt.NDArray[np.bool_]) -> TrialSet:
        """Subset trials — used for stratified reporting."""
        return TrialSet(
            score=self.score[mask],
            is_genuine=self.is_genuine[mask],
            probe_row=self.probe_row[mask],
            probe_subject=self.probe_subject[mask],
            gallery_student=self.gallery_student[mask],
            section=self.section[mask],
        )


@dataclass(frozen=True)
class SectionScores:
    """Per-section score matrix, retained for the group-mode assignment simulation."""

    section: str
    probe_rows: npt.NDArray[np.int64]  # (n_probes,) index into manifest
    students: npt.NDArray[np.object_]  # (n_students,) gallery student ids
    scores: npt.NDArray[np.float64]  # (n_probes, n_students) max-over-templates


def build(dataset: Dataset) -> tuple[TrialSet, list[SectionScores]]:
    """Build the full trial set and the per-section score matrices."""
    manifest = dataset.manifest
    subject_codes = {
        s: i for i, s in enumerate(sorted(manifest["student_id"].astype(str).unique()))
    }

    per_section: list[SectionScores] = []
    for section, rows in manifest.groupby("section_id", sort=True):
        section_scores = _score_section(dataset, str(section), rows)
        if section_scores is not None:
            per_section.append(section_scores)

    if not per_section:
        raise ValueError("no section produced any trials — check role/section_id columns")

    return _flatten(per_section, manifest, subject_codes), per_section


def _score_section(dataset: Dataset, section: str, rows: pd.DataFrame) -> SectionScores | None:
    templates = rows[rows["role"] == "template"]
    probes = rows[rows["role"] == "probe"]
    if templates.empty or probes.empty:
        return None

    probe_rows = probes.index.to_numpy(dtype=np.int64)
    probe_emb = dataset.embeddings[probe_rows].astype(np.float64)

    students = np.array(sorted(templates["student_id"].astype(str).unique()), dtype=object)
    template_student = templates["student_id"].astype(str).to_numpy()
    template_rows = templates.index.to_numpy(dtype=np.int64)

    # (n_probes, n_templates) cosine similarity, then max within each student's columns.
    sim = probe_emb @ dataset.embeddings[template_rows].astype(np.float64).T
    scores = np.empty((probe_rows.size, students.size), dtype=np.float64)
    for j, student in enumerate(students):
        cols = np.flatnonzero(template_student == student)
        scores[:, j] = sim[:, cols].max(axis=1)

    return SectionScores(section=section, probe_rows=probe_rows, students=students, scores=scores)


def _flatten(
    per_section: list[SectionScores],
    manifest: pd.DataFrame,
    subject_codes: dict[str, int],
) -> TrialSet:
    score_parts, genuine_parts, row_parts, student_parts, section_parts = [], [], [], [], []

    for sec in per_section:
        n_probes, n_students = sec.scores.shape
        probe_student = manifest.loc[sec.probe_rows, "student_id"].astype(str).to_numpy()

        score_parts.append(sec.scores.ravel())
        genuine_parts.append((probe_student[:, None] == sec.students[None, :].astype(str)).ravel())
        row_parts.append(np.repeat(sec.probe_rows, n_students))
        student_parts.append(np.tile(sec.students, n_probes))
        section_parts.append(np.full(n_probes * n_students, sec.section, dtype=object))

    probe_row = np.concatenate(row_parts)
    probe_student_ids = manifest.loc[probe_row, "student_id"].astype(str).to_numpy()

    return TrialSet(
        score=np.concatenate(score_parts),
        is_genuine=np.concatenate(genuine_parts),
        probe_row=probe_row,
        probe_subject=np.array([subject_codes[s] for s in probe_student_ids], dtype=np.int64),
        gallery_student=np.concatenate(student_parts),
        section=np.concatenate(section_parts),
    )
