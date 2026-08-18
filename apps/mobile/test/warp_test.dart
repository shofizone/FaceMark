import 'package:facemark_mobile/src/face/align.dart';
import 'package:facemark_mobile/src/face/warp.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;

/// Tests for the crop warp — the step between alignment and the model.
///
/// Runs in the pure Dart VM, so it needs no device. That matters here: ML Kit ships no
/// arm64 simulator slice, so the full on-device pipeline cannot run on an Apple Silicon
/// simulator at all, and these tests plus `parity_test.dart` are what can be verified
/// without physical hardware.
///
/// The bug being guarded against is forward-vs-inverse mapping. A forward map leaves
/// unwritten holes wherever the transform scales up, which shows as a speckled crop —
/// and a speckled crop still embeds to *something*, so it degrades matching silently.
void main() {
  /// A horizontal ramp: red = x, green = y. Makes it trivial to assert where a
  /// destination pixel was sampled from.
  img.Image ramp(int w, int h) {
    final image = img.Image(width: w, height: h, numChannels: 3);
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        image.setPixelRgb(x, y, (x % 256), (y % 256), 128);
      }
    }
    return image;
  }

  group('warpToCrop', () {
    test('identity transform copies the top-left region unchanged', () {
      final source = ramp(200, 200);
      const identity = SimilarityTransform(1, 0, 0, 0);
      final crop = warpToCrop(source, identity, 112);

      expect(crop.width, 112);
      expect(crop.height, 112);

      for (final (x, y) in [(0, 0), (50, 50), (111, 111)]) {
        final p = crop.getPixel(x, y);
        expect(p.r, closeTo(x, 1), reason: 'red encodes source x at ($x,$y)');
        expect(p.g, closeTo(y, 1), reason: 'green encodes source y at ($x,$y)');
      }
    });

    test('every destination pixel is written — no holes when scaling up', () {
      // A 4x upscale. Forward mapping would write only every 4th pixel and leave the
      // rest black; inverse mapping fills all of them.
      final source = ramp(64, 64);
      const upscale = SimilarityTransform(4, 0, 0, 0);
      final crop = warpToCrop(source, upscale, 112);

      var black = 0;
      for (var y = 0; y < 112; y++) {
        for (var x = 0; x < 112; x++) {
          final p = crop.getPixel(x, y);
          if (p.r == 0 && p.g == 0 && p.b == 0) black++;
        }
      }
      expect(black, 0, reason: 'a hole here means forward instead of inverse mapping');
    });

    test('translation shifts the sampled window', () {
      final source = ramp(200, 200);
      // Destination (0,0) should come from source (20,10).
      const shifted = SimilarityTransform(1, 0, -20, -10);
      final crop = warpToCrop(source, shifted, 112);

      final p = crop.getPixel(0, 0);
      expect(p.r, closeTo(20, 1));
      expect(p.g, closeTo(10, 1));
    });

    test('samples are clamped at the source edges rather than going black', () {
      // A face near the frame edge produces sample points just outside it. A black
      // border would look to the model like a shadow across the cheek.
      final source = ramp(64, 64);
      const offEdge = SimilarityTransform(1, 0, 40, 40);
      final crop = warpToCrop(source, offEdge, 112);

      final corner = crop.getPixel(111, 111);
      expect(corner.b, 128, reason: 'clamped sample keeps the source blue channel');
    });

    test('a landmark round-trips to its reference position', () {
      // The property that actually matters: fit a transform from landmarks to the
      // ArcFace reference points, and the eye that was at (60,80) in the source must
      // land on the reference eye coordinate in the crop.
      final sourceLandmarks = [
        const Point(60, 80),
        const Point(120, 80),
        const Point(90, 110),
        const Point(70, 140),
        const Point(110, 140),
      ];
      const reference = [
        Point(38.2946, 51.6963),
        Point(73.5318, 51.5014),
        Point(56.0252, 71.7366),
        Point(41.5493, 92.3655),
        Point(70.7299, 92.2041),
      ];

      final transform = estimateSimilarity(sourceLandmarks, reference);

      for (var i = 0; i < sourceLandmarks.length; i++) {
        final mapped = transform.apply(sourceLandmarks[i]);
        // Not exact: five points over-determine a four-parameter fit, so the transform
        // is a least-squares compromise. Within a couple of pixels is the expectation.
        expect(mapped.x, closeTo(reference[i].x, 2.5));
        expect(mapped.y, closeTo(reference[i].y, 2.5));
      }
    });

    test('inverse of the inverse is the original transform', () {
      const t = SimilarityTransform(1.7, -0.9, 12.0, -4.0);
      final back = t.inverse.inverse;

      expect(back.a, closeTo(t.a, 1e-9));
      expect(back.b, closeTo(t.b, 1e-9));
      expect(back.tx, closeTo(t.tx, 1e-9));
      expect(back.ty, closeTo(t.ty, 1e-9));
    });

    test('inverse actually undoes the transform', () {
      const t = SimilarityTransform(1.7, -0.9, 12.0, -4.0);
      const p = Point(37.0, -11.5);
      final roundTripped = t.inverse.apply(t.apply(p));

      expect(roundTripped.x, closeTo(p.x, 1e-9));
      expect(roundTripped.y, closeTo(p.y, 1e-9));
    });
  });

  group('quality measurements', () {
    test('brightness of a flat grey image is that grey', () {
      final flat = img.Image(width: 32, height: 32, numChannels: 3);
      img.fill(flat, color: img.ColorRgb8(100, 100, 100));
      expect(meanBrightness(flat), closeTo(100, 0.5));
    });

    test('a flat image has near-zero laplacian variance', () {
      final flat = img.Image(width: 32, height: 32, numChannels: 3);
      img.fill(flat, color: img.ColorRgb8(128, 128, 128));
      expect(laplacianVariance(flat), closeTo(0, 1e-6));
    });

    test('a sharp checkerboard scores far above a blurred one', () {
      final sharp = img.Image(width: 32, height: 32, numChannels: 3);
      for (var y = 0; y < 32; y++) {
        for (var x = 0; x < 32; x++) {
          final v = ((x ~/ 2) + (y ~/ 2)) % 2 == 0 ? 255 : 0;
          sharp.setPixelRgb(x, y, v, v, v);
        }
      }
      final blurred = img.gaussianBlur(sharp.clone(), radius: 3);

      expect(laplacianVariance(sharp), greaterThan(laplacianVariance(blurred) * 5));
    });
  });
}
