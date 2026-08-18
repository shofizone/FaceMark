/// Matching: cosine similarity, the dual-threshold decision, and group assignment.
///
/// Port of `apps/admin/lib/face/match.ts`. Every rule here is an ADR: max-over-templates
/// and section scoping (ADR-0006), the uncertain band (ADR-0002), and the unknown sink
/// (ADR-0010).
library;

import 'dart:math' as math;
import 'dart:typed_data';

import 'hungarian.dart';


class GalleryTemplate {
  const GalleryTemplate({required this.studentId, required this.vector});
  final String studentId;
  final Float32List vector;
}

class GalleryStudent {
  const GalleryStudent({
    required this.studentId,
    required this.name,
    this.alwaysConfirm = false,
  });
  final String studentId;
  final String name;

  /// Lookalike policy from enrollment — forced to review regardless of score.
  final bool alwaysConfirm;
}

class Thresholds {
  const Thresholds({required this.tAccept, required this.tReject});

  /// At or above: auto-suggest as present.
  final double tAccept;

  /// Below: not attributed to anyone.
  final double tReject;
}

enum FaceState { matched, uncertain, unknown }

class FaceDecision {
  const FaceDecision({
    required this.faceIndex,
    required this.studentId,
    required this.score,
    required this.state,
    this.forcedReason,
  });

  final int faceIndex;
  final String? studentId;
  final double score;
  final FaceState state;

  /// Set when the state was forced to [FaceState.uncertain] despite a confident score.
  final String? forcedReason;
}

/// Cosine similarity of two L2-normalised vectors.
double cosine(Float32List a, Float32List b) {
  if (a.length != b.length) {
    // ADR-0005: never compare across model versions. Differing lengths mean exactly
    // that, and silently returning a number here would be the worst possible outcome.
    throw ArgumentError('embedding dimension mismatch: ${a.length} vs ${b.length}');
  }
  var sum = 0.0;
  for (var i = 0; i < a.length; i++) {
    sum += a[i] * b[i];
  }
  return sum;
}

Float32List l2Normalise(Float32List v) {
  var sum = 0.0;
  for (var i = 0; i < v.length; i++) {
    sum += v[i] * v[i];
  }
  final norm = math.sqrt(sum);
  if (norm == 0) return v;
  final out = Float32List(v.length);
  for (var i = 0; i < v.length; i++) {
    out[i] = v[i] / norm;
  }
  return out;
}

/// Score every probe face against every gallery student.
///
/// A student's score is the **max** over their templates, not the mean — a student with
/// one excellent and one poor template should match on the excellent one, which is the
/// entire reason for storing several.
List<List<double>> scoreMatrix(
  List<Float32List> faces,
  List<GalleryStudent> students,
  List<GalleryTemplate> templates,
) {
  final byStudent = <String, List<Float32List>>{};
  for (final t in templates) {
    byStudent.putIfAbsent(t.studentId, () => []).add(t.vector);
  }

  return [
    for (final face in faces)
      [
        for (final student in students)
          () {
            final vectors = byStudent[student.studentId];
            if (vectors == null || vectors.isEmpty) return -1.0;
            var best = -1.0;
            for (final v in vectors) {
              final s = cosine(face, v);
              if (s > best) best = s;
            }
            return best;
          }(),
      ],
  ];
}

/// Group-mode decision: joint one-to-one assignment with an unknown sink.
///
/// Two properties a per-face argmax cannot give:
///
///  - **No student is claimed twice.** With lookalikes, two faces can both score
///    highest on the same student; the joint solve gives them to whoever wants them
///    more.
///  - **Faces can be declined.** The sink column lets a visitor, the teacher, or a face
///    through a doorway come out as "not recognised" instead of being force-matched to
///    whichever student happens to be least dissimilar. That force-match is the single
///    worst error this system can make.
List<FaceDecision> decideGroup(
  List<Float32List> faces,
  List<GalleryStudent> students,
  List<GalleryTemplate> templates,
  Thresholds thresholds,
) {
  if (faces.isEmpty) return const [];

  final scores = scoreMatrix(faces, students, templates);
  final nStudents = students.length;
  final nFaces = faces.length;

  // One private sink column per face, so any number of faces can decline
  // independently. A single shared sink would let only one face be unknown.
  const forbidden = 1e6;
  final cost = <List<double>>[];
  for (var i = 0; i < nFaces; i++) {
    final row = List.filled(nStudents + nFaces, forbidden);
    for (var j = 0; j < nStudents; j++) {
      row[j] = -scores[i][j];
    }
    row[nStudents + i] = -thresholds.tReject; // ADR-0010: sink derives from T_reject
    cost.add(row);
  }

  final assignment = solveAssignment(cost, nFaces, nStudents + nFaces);

  return [
    for (var faceIndex = 0; faceIndex < nFaces; faceIndex++)
      () {
        final column = assignment[faceIndex];
        if (column == unassigned || column >= nStudents) {
          return FaceDecision(
            faceIndex: faceIndex,
            studentId: null,
            score: scores[faceIndex].isEmpty ? -1 : scores[faceIndex][0],
            state: FaceState.unknown,
          );
        }
        return _applyThresholds(
          faceIndex,
          students[column],
          scores[faceIndex][column],
          thresholds,
        );
      }(),
  ];
}

/// The dual-threshold rule (ADR-0002), applied after assignment.
///
/// Assignment optimality never overrides the threshold policy: a face the solver placed
/// confidently still goes to review if its score lands in the band. The solver's job is
/// *who*, not *how sure*.
FaceDecision _applyThresholds(
  int faceIndex,
  GalleryStudent student,
  double score,
  Thresholds thresholds,
) {
  if (score < thresholds.tReject) {
    return FaceDecision(
      faceIndex: faceIndex,
      studentId: null,
      score: score,
      state: FaceState.unknown,
    );
  }
  if (student.alwaysConfirm) {
    // Enrollment found a lookalike for this student. Never auto-accept them, however
    // high the score — a confident wrong answer is precisely the risk being managed.
    return FaceDecision(
      faceIndex: faceIndex,
      studentId: student.studentId,
      score: score,
      state: FaceState.uncertain,
      forcedReason: 'always_confirm',
    );
  }
  return FaceDecision(
    faceIndex: faceIndex,
    studentId: student.studentId,
    score: score,
    state: score >= thresholds.tAccept ? FaceState.matched : FaceState.uncertain,
  );
}
