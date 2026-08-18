"""Synthetic dataset generation.

Exists so the harness can be developed, tested, and demonstrated **before any real face
data is collected** — and so a change to the harness can be checked for metric drift
against a fixed seed.

The vectors are Gaussian, not faces. Nothing here is biometric data. Do not read the
absolute accuracy numbers from a synthetic run as evidence about anything: the
separation is a parameter, not a measurement.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

LIGHTING = ("overhead", "backlit", "mixed", "dim")
SKIN_TONES = ("mst-2", "mst-4", "mst-6", "mst-8")
GENDERS = ("f", "m")
AGE_BANDS = ("18-20", "21-23", "24+")

#: How strongly every subject shares a common direction. Real face embeddings are not
#: near-orthogonal the way random high-dimensional vectors are — impostor pairs sit
#: around 0.3 cosine, not 0.0. Without this, the synthetic impostor distribution is
#: unrealistically easy and every threshold looks better than it would in production.
#: ``cos(c_i, c_j) ≈ a² / (a² + 1)``, so a = 0.655 gives ≈ 0.3.
COMMON_DIRECTION_WEIGHT = 0.655

#: Cosine of a probe to its own subject centroid, by condition. Lower = harder.
#: Tuned so a default run sits near the Phase 0 bar rather than comfortably above it —
#: a demo that always passes teaches nothing about the gates.
CONDITION_COS = {
    "overhead": 0.86,
    "mixed": 0.80,
    "backlit": 0.71,
    "dim": 0.64,
}

#: ``(face_px, cosine penalty)`` — the back-row effect: fewer pixels, worse embedding.
FACE_PX_PENALTY = ((48, 0.22), (72, 0.11), (110, 0.04), (150, 0.0))

TEMPLATE_COS = 0.92
#: Extra penalty for the deliberately harder cohort, so the fairness gate has something
#: real to catch rather than always reporting a clean sheet.
HARD_COHORT_PENALTY = 0.09


def generate(
    out: Path,
    *,
    students: int = 50,
    sections: int = 2,
    templates_per_student: int = 7,
    probes_per_student: int = 16,  # 4 lighting conditions × 4 face-size bands, fully crossed
    unknown_faces: int = 8,
    dim: int = 512,
    seed: int = 7,
) -> Path:
    """Write a synthetic dataset to ``out`` and return the path."""
    rng = np.random.default_rng(seed)
    out.mkdir(parents=True, exist_ok=True)

    common = rng.normal(size=dim)
    common /= np.linalg.norm(common)

    individual = rng.normal(size=(students, dim))
    individual /= np.linalg.norm(individual, axis=1, keepdims=True)
    centroids = COMMON_DIRECTION_WEIGHT * common + individual
    centroids /= np.linalg.norm(centroids, axis=1, keepdims=True)

    vectors: list[np.ndarray] = []
    rows: list[dict[str, object]] = []

    def emit(vec: np.ndarray, **fields: object) -> None:
        vectors.append(vec)
        rows.append(fields)

    # Demographics are drawn independently rather than cycled modularly. Modular
    # assignment silently confounds the attributes with each other — with 4 skin tones
    # and 2 age bands, every "mst-8" student lands in the same age band, and the
    # stratified report then blames whichever column happens to be checked first.
    demo_rng = np.random.default_rng(seed + 1_000)
    skin_tones = demo_rng.choice(SKIN_TONES, size=students)
    genders = demo_rng.choice(GENDERS, size=students)
    age_bands = demo_rng.choice(AGE_BANDS, size=students)

    for s in range(students):
        section = f"SEC-{s % sections + 1:02d}"
        demo = {
            "skin_tone": str(skin_tones[s]),
            "apparent_gender": str(genders[s]),
            "age_band": str(age_bands[s]),
        }
        # A deliberately harder cohort, so the fairness gate has something to catch.
        hard = demo["skin_tone"] == "mst-8"

        for t in range(templates_per_student):
            emit(
                _at_cosine(rng, centroids[s], TEMPLATE_COS, dim),
                face_id=f"S{s:03d}-T{t}",
                student_id=f"STU-{s:03d}",
                section_id=section,
                role="template",
                capture="individual",
                face_px=160,
                lighting="overhead",
                session_id="enroll",
                shot_id="",
                **demo,
            )

        for p in range(probes_per_student):
            # Fully cross lighting with face size. Cycling both on `p` would confound
            # them — the worst lighting would always land on the easiest face size, and
            # the stratified report would be measuring the generator, not the model.
            lighting = LIGHTING[p % len(LIGHTING)]
            face_px, size_penalty = FACE_PX_PENALTY[(p // len(LIGHTING)) % len(FACE_PX_PENALTY)]
            target = (
                CONDITION_COS[lighting]
                - size_penalty
                - (HARD_COHORT_PENALTY if hard else 0.0)
                + rng.normal(scale=0.02)
            )
            capture = "group" if face_px < 120 else "individual"
            emit(
                _at_cosine(rng, centroids[s], float(np.clip(target, 0.1, 0.99)), dim),
                face_id=f"S{s:03d}-P{p}",
                student_id=f"STU-{s:03d}",
                section_id=section,
                role="probe",
                capture=capture,
                face_px=face_px,
                lighting=lighting,
                session_id=f"sess-{p % 4}",
                shot_id=f"shot-{p % 3}" if capture == "group" else "",
                **demo,
            )

    # Non-enrolled faces in group shots: the teacher, visitors, a face through a doorway.
    # ADR-0010's sink population. They can only ever produce a false accept.
    for u in range(unknown_faces):
        stranger = rng.normal(size=dim)
        stranger /= np.linalg.norm(stranger)
        vec = COMMON_DIRECTION_WEIGHT * common + stranger
        emit(
            vec / np.linalg.norm(vec),
            face_id=f"UNK-{u:03d}",
            student_id=f"UNKNOWN-{u:03d}",
            section_id=f"SEC-{u % sections + 1:02d}",
            role="probe",
            capture="group",
            face_px=90,
            lighting="mixed",
            session_id="sess-0",
            shot_id=f"shot-{u % 3}",
            skin_tone="mst-4",
            apparent_gender=GENDERS[u % 2],
            age_band="21-23",
        )

    embeddings = np.stack(vectors).astype(np.float32)
    embeddings /= np.linalg.norm(embeddings, axis=1, keepdims=True)

    np.save(out / "embeddings.npy", embeddings)
    pd.DataFrame(rows).to_csv(out / "manifest.csv", index=False)
    (out / "meta.json").write_text(
        json.dumps(
            {
                "model_version": f"synthetic-v1-seed{seed}",
                "dim": dim,
                "synthetic": True,
                "consent_ref": "N/A — synthetic Gaussian vectors, not face data",
                "warning": (
                    "Accuracy figures from this dataset describe the generator, not any model."
                ),
            },
            indent=2,
        )
        + "\n"
    )
    return out


def _at_cosine(
    rng: np.random.Generator, centroid: np.ndarray, target_cos: float, dim: int
) -> np.ndarray:
    """Draw a unit vector at exactly ``target_cos`` cosine similarity to ``centroid``.

    Constructing the angle directly, rather than adding isotropic noise and hoping, is
    what makes the generator's difficulty a knob instead of a surprise: additive noise
    in 512 dimensions swamps a unit centroid at scales that look small.
    """
    perpendicular = rng.normal(size=dim)
    perpendicular -= (perpendicular @ centroid) * centroid
    perpendicular /= np.linalg.norm(perpendicular)
    vec = target_cos * centroid + np.sqrt(1.0 - target_cos**2) * perpendicular
    return np.asarray(vec / np.linalg.norm(vec))
