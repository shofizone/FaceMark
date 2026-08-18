/// 5-point face alignment — the similarity warp to the ArcFace reference geometry.
///
/// A direct port of `apps/admin/lib/face/align.ts`. The two implementations must agree
/// on the same input: they feed the same model, and a divergence here degrades cosine
/// similarity *silently* — matching simply gets worse, with no error anywhere. That is
/// the failure mode ADR-0007 exists to catch, and why `test/align_test.dart` mirrors
/// the TypeScript test cases value for value.
library;

import 'dart:math' as math;


class Point {
  const Point(this.x, this.y);
  final double x;
  final double y;

  @override
  String toString() => 'Point(${x.toStringAsFixed(3)}, ${y.toStringAsFixed(3)})';
}

/// Uniform scale + rotation + translation. No reflection, no shear.
///
///   x' = a·x − b·y + tx
///   y' = b·x + a·y + ty
///
/// The same four-parameter model skimage's `SimilarityTransform` uses, which is what
/// InsightFace's reference alignment is built on.
class SimilarityTransform {
  const SimilarityTransform(this.a, this.b, this.tx, this.ty);
  final double a;
  final double b;
  final double tx;
  final double ty;

  Point apply(Point p) => Point(a * p.x - b * p.y + tx, b * p.x + a * p.y + ty);

  /// The uniform scale factor implied by the transform.
  double get scale => math.sqrt(a * a + b * b);

  /// Inverse transform, used to map destination pixels back into the source image.
  SimilarityTransform get inverse {
    final denom = a * a + b * b;
    if (denom == 0) throw StateError('degenerate transform cannot be inverted');
    final ia = a / denom;
    final ib = -b / denom;
    return SimilarityTransform(ia, ib, -(ia * tx - ib * ty), -(ib * tx + ia * ty));
  }
}

class DegenerateLandmarksError extends Error {
  DegenerateLandmarksError(this.message);
  final String message;
  @override
  String toString() => 'DegenerateLandmarksError: $message';
}

/// Least-squares fit of the similarity transform mapping [src] onto [dst].
///
/// Solved as a linear system in (a, b, tx, ty) rather than via Umeyama/SVD. For a
/// similarity transform without reflection the two are equivalent, and the linear form
/// has no SVD to get subtly wrong — which matters, because a subtly wrong alignment is
/// indistinguishable from a weak model.
SimilarityTransform estimateSimilarity(List<Point> src, List<Point> dst) {
  if (src.length != dst.length || src.length < 2) {
    throw ArgumentError('need >= 2 matched points, got ${src.length}/${dst.length}');
  }

  // Normal equations for the 2n x 4 system.
  final ata = List.generate(4, (_) => List.filled(4, 0.0));
  final atb = List.filled(4, 0.0);

  for (var i = 0; i < src.length; i++) {
    final s = src[i];
    final d = dst[i];
    final rows = <(List<double>, double)>[
      ([s.x, -s.y, 1, 0], d.x),
      ([s.y, s.x, 0, 1], d.y),
    ];
    for (final (r, y) in rows) {
      for (var m = 0; m < 4; m++) {
        for (var n = 0; n < 4; n++) {
          ata[m][n] += r[m] * r[n];
        }
        atb[m] += r[m] * y;
      }
    }
  }

  final solved = _solve4x4(ata, atb);
  return SimilarityTransform(solved[0], solved[1], solved[2], solved[3]);
}

/// Gaussian elimination with partial pivoting. Four unknowns; no library warranted.
List<double> _solve4x4(List<List<double>> matrix, List<double> rhs) {
  final m = List.generate(4, (i) => [...matrix[i], rhs[i]]);

  for (var col = 0; col < 4; col++) {
    var pivot = col;
    for (var row = col + 1; row < 4; row++) {
      if (m[row][col].abs() > m[pivot][col].abs()) pivot = row;
    }
    final tmp = m[col];
    m[col] = m[pivot];
    m[pivot] = tmp;

    final pivotValue = m[col][col];
    if (pivotValue.abs() < 1e-12) {
      // Coincident landmarks leave scale and rotation undetermined. Refusing beats
      // emitting an arbitrary transform that the rest of the pipeline then trusts.
      throw DegenerateLandmarksError(
        'landmark configuration is degenerate; cannot estimate alignment',
      );
    }

    for (var row = 0; row < 4; row++) {
      if (row == col) continue;
      final factor = m[row][col] / pivotValue;
      for (var k = col; k <= 4; k++) {
        m[row][k] -= factor * m[col][k];
      }
    }
  }

  return [for (var i = 0; i < 4; i++) m[i][4] / m[i][i]];
}
