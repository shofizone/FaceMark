import 'dart:math' as math;
import 'dart:typed_data';

import 'package:facemark_mobile/src/face/align.dart';
import 'package:facemark_mobile/src/face/hungarian.dart';
import 'package:facemark_mobile/src/face/match.dart';
import 'package:flutter_test/flutter_test.dart';

/// Mirrors `apps/admin/lib/face/match.spec.ts` case for case, with the same fixtures
/// and the same expected values.
///
/// The point is not coverage — it is parity. Both stacks feed the same model file, so
/// if they disagree about alignment or the threshold rules then one of them is matching
/// by rules it was never calibrated for, and the symptom is a quiet accuracy loss
/// rather than a failure. ADR-0007.
void main() {
  const thresholds = Thresholds(tAccept: 0.6, tReject: 0.3);

  Float32List unit(List<double> values) => l2Normalise(Float32List.fromList(values));

  // Four dimensions, three used by the gallery. The spare axis is orthogonal to every
  // template, which lets a probe sit at an *exact* similarity to one student while
  // scoring zero against the others.
  final students = <GalleryStudent>[
    const GalleryStudent(studentId: 'A', name: 'Amina'),
    const GalleryStudent(studentId: 'B', name: 'Bilal'),
    const GalleryStudent(studentId: 'C', name: 'Chandni'),
  ];

  final templates = <GalleryTemplate>[
    GalleryTemplate(studentId: 'A', vector: unit([1, 0, 0, 0])),
    GalleryTemplate(studentId: 'B', vector: unit([0, 1, 0, 0])),
    GalleryTemplate(studentId: 'C', vector: unit([0, 0, 1, 0])),
  ];

  /// A probe with cosine exactly [similarity] to student A, and 0 to everyone else.
  Float32List faceLike(double similarity) =>
      unit([similarity, 0, 0, math.sqrt(1 - similarity * similarity)]);

  group('cosine', () {
    test('is 1 for identical unit vectors', () {
      expect(cosine(unit([1, 2, 3]), unit([1, 2, 3])), closeTo(1, 1e-6));
    });

    test('is 0 for orthogonal vectors', () {
      expect(cosine(unit([1, 0, 0]), unit([0, 1, 0])), closeTo(0, 1e-6));
    });

    test('refuses to compare different dimensions', () {
      expect(
        () => cosine(Float32List(512), Float32List(128)),
        throwsA(isA<ArgumentError>()),
      );
    });
  });

  group('scoreMatrix', () {
    test('takes the max over a student\'s templates, not the mean', () {
      final withTwo = <GalleryTemplate>[
        GalleryTemplate(studentId: 'A', vector: unit([1, 0, 0, 0])),
        GalleryTemplate(studentId: 'A', vector: unit([0, 1, 0, 0])),
      ];
      final scores = scoreMatrix([unit([1, 0, 0, 0])], [students[0]], withTwo);
      expect(scores[0][0], closeTo(1, 1e-6)); // mean would be 0.5
    });

    test('returns -1 for a student with no templates', () {
      expect(scoreMatrix([faceLike(0.9)], students, const []), [
        [-1.0, -1.0, -1.0],
      ]);
    });
  });

  group('decideGroup — dual threshold (ADR-0002)', () {
    test('marks a confident match', () {
      final d = decideGroup([faceLike(0.85)], students, templates, thresholds).first;
      expect(d.state, FaceState.matched);
      expect(d.studentId, 'A');
    });

    test('routes a mid-band score to teacher review', () {
      final d = decideGroup([faceLike(0.45)], students, templates, thresholds).first;
      expect(d.state, FaceState.uncertain);
      expect(d.studentId, 'A');
    });

    test('marks a below-T_reject face unknown and attributes it to nobody', () {
      final d = decideGroup([faceLike(0.1)], students, templates, thresholds).first;
      expect(d.state, FaceState.unknown);
      expect(d.studentId, isNull);
    });

    test('forces a lookalike-flagged student to review despite a perfect score', () {
      final flagged = [
        const GalleryStudent(studentId: 'A', name: 'Amina', alwaysConfirm: true),
      ];
      final d = decideGroup(
        [faceLike(0.99)],
        flagged,
        [templates[0]],
        thresholds,
      ).first;
      expect(d.state, FaceState.uncertain);
      expect(d.forcedReason, 'always_confirm');
    });
  });

  group('decideGroup — unknown sink (ADR-0010)', () {
    test('declines a stranger instead of force-matching them', () {
      final decisions = decideGroup(
        [faceLike(0.9), faceLike(0.1)],
        students,
        templates,
        thresholds,
      );
      expect(decisions[0].studentId, 'A');
      expect(decisions[1].state, FaceState.unknown);
      expect(decisions[1].studentId, isNull);
    });

    test('lets every face decline independently', () {
      final decisions = decideGroup(
        [faceLike(0.05), faceLike(0.1), faceLike(0.15)],
        students,
        templates,
        thresholds,
      );
      expect(decisions.every((d) => d.state == FaceState.unknown), isTrue);
    });

    test('never assigns one student to two faces', () {
      final decisions = decideGroup(
        [unit([0.9, 0.5, 0, 0]), unit([0.85, 0.55, 0, 0])],
        students,
        templates,
        thresholds,
      );
      final claimed = decisions.map((d) => d.studentId).whereType<String>().toList();
      expect(claimed.toSet().length, claimed.length);
    });

    test('does not perturb other assignments when a stranger joins the frame', () {
      final faces = [unit([1, 0, 0, 0]), unit([0, 1, 0, 0])];
      final before = decideGroup(faces, students, templates, thresholds);
      final after = decideGroup(
        [...faces, faceLike(0.1)],
        students,
        templates,
        thresholds,
      );

      expect(
        after.take(2).map((d) => d.studentId).toList(),
        before.map((d) => d.studentId).toList(),
      );
      expect(after[2].state, FaceState.unknown);
    });

    test('returns nothing for no faces', () {
      expect(decideGroup(const [], students, templates, thresholds), isEmpty);
    });
  });

  group('solveAssignment', () {
    test('picks the minimum-cost assignment', () {
      expect(
        solveAssignment([
          [1, 5],
          [5, 1],
        ], 2, 2),
        [0, 1],
      );
    });

    test('prefers the globally optimal pairing over the greedy one', () {
      // Greedy takes row0->col0 (cost 1), forcing row1->col1 (cost 100), total 101.
      // Optimal is row0->col1, row1->col0, total 4.
      expect(
        solveAssignment([
          [1, 2],
          [2, 100],
        ], 2, 2),
        [1, 0],
      );
    });

    test('handles more columns than rows', () {
      expect(
        solveAssignment([
          [5, 1, 9],
        ], 1, 3),
        [1],
      );
    });

    test('rejects fewer columns than rows', () {
      expect(
        () => solveAssignment([
          [1],
          [2],
        ], 2, 1),
        throwsArgumentError,
      );
    });

    test('returns nothing for no rows', () {
      expect(solveAssignment(const [], 0, 3), isEmpty);
      expect(unassigned, -1);
    });
  });

  group('estimateSimilarity (ADR-0007 alignment)', () {
    const src = [Point(0, 0), Point(10, 0), Point(10, 10), Point(0, 10)];

    test('recovers an exact translation', () {
      final dst = src.map((p) => Point(p.x + 5, p.y - 3)).toList();
      final t = estimateSimilarity(src, dst);

      expect(t.a, closeTo(1, 1e-6));
      expect(t.b, closeTo(0, 1e-6));
      expect(t.tx, closeTo(5, 1e-6));
      expect(t.ty, closeTo(-3, 1e-6));
    });

    test('recovers an exact uniform scale', () {
      final dst = src.map((p) => Point(p.x * 2.5, p.y * 2.5)).toList();
      expect(estimateSimilarity(src, dst).scale, closeTo(2.5, 1e-6));
    });

    test('recovers a 90 degree rotation', () {
      final dst = src.map((p) => Point(-p.y, p.x)).toList();
      final t = estimateSimilarity(src, dst);

      expect(t.a, closeTo(0, 1e-6));
      expect(t.b, closeTo(1, 1e-6));
      for (var i = 0; i < src.length; i++) {
        final mapped = t.apply(src[i]);
        expect(mapped.x, closeTo(dst[i].x, 1e-5));
        expect(mapped.y, closeTo(dst[i].y, 1e-5));
      }
    });

    test('introduces no shear when the data contains some', () {
      // A similarity transform has 4 degrees of freedom and cannot represent shear. It
      // must fit the closest shear-free transform rather than distorting the crop — a
      // sheared face embeds to a different point in the space.
      final sheared = src.map((p) => Point(p.x + 0.4 * p.y, p.y)).toList();
      final t = estimateSimilarity(src, sheared);

      final e0 = t.apply(const Point(0, 0));
      final e1 = t.apply(const Point(1, 0));
      final e2 = t.apply(const Point(0, 1));
      final axis1 = Point(e1.x - e0.x, e1.y - e0.y);
      final axis2 = Point(e2.x - e0.x, e2.y - e0.y);

      expect(axis1.x * axis2.x + axis1.y * axis2.y, closeTo(0, 1e-6)); // orthogonal
      expect(
        math.sqrt(axis1.x * axis1.x + axis1.y * axis1.y),
        closeTo(math.sqrt(axis2.x * axis2.x + axis2.y * axis2.y), 1e-6),
      ); // uniform
    });

    test('accepts collinear landmarks, which a similarity transform can still fit', () {
      // Collinear points defeat an *affine* fit but not a similarity one, which needs
      // only two distinct points to pin down scale and rotation.
      const collinear = [Point(0, 0), Point(1, 0), Point(2, 0)];
      final t = estimateSimilarity(
        collinear,
        collinear.map((p) => Point(p.x * 2, p.y * 2)).toList(),
      );
      expect(t.scale, closeTo(2, 1e-6));
    });

    test('refuses coincident landmarks rather than emitting a garbage crop', () {
      const coincident = [Point(1, 1), Point(1, 1), Point(1, 1)];
      expect(
        () => estimateSimilarity(coincident, coincident),
        throwsA(isA<DegenerateLandmarksError>()),
      );
    });
  });
}
