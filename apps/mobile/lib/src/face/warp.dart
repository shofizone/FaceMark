/// Warp a detected face into the model's 112×112 input crop.
///
/// Inverse mapping with bilinear sampling: for each destination pixel, find where it
/// came from in the source. Forward mapping would leave holes wherever the transform
/// scales up, and the browser's canvas does the same thing internally — which is what
/// keeps the two crops comparable.
library;

import 'package:image/image.dart' as img;

import 'align.dart';

img.Image warpToCrop(img.Image source, SimilarityTransform transform, int size) {
  final inverse = transform.inverse;
  final out = img.Image(width: size, height: size, numChannels: 3);

  for (var y = 0; y < size; y++) {
    for (var x = 0; x < size; x++) {
      final src = inverse.apply(Point(x.toDouble(), y.toDouble()));
      final pixel = _sampleBilinear(source, src.x, src.y);
      out.setPixelRgb(x, y, pixel.$1, pixel.$2, pixel.$3);
    }
  }
  return out;
}

/// Bilinear sample, clamped at the edges.
///
/// Clamping rather than returning black: a face near the frame edge produces sample
/// points just outside it, and a black border would look to the model like a shadow
/// across the cheek.
(int, int, int) _sampleBilinear(img.Image image, double x, double y) {
  final x0 = x.floor();
  final y0 = y.floor();
  final fx = x - x0;
  final fy = y - y0;

  int cx(int v) => v.clamp(0, image.width - 1);
  int cy(int v) => v.clamp(0, image.height - 1);

  final p00 = image.getPixel(cx(x0), cy(y0));
  final p10 = image.getPixel(cx(x0 + 1), cy(y0));
  final p01 = image.getPixel(cx(x0), cy(y0 + 1));
  final p11 = image.getPixel(cx(x0 + 1), cy(y0 + 1));

  double lerp(num a, num b, num c, num d) =>
      (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;

  return (
    lerp(p00.r, p10.r, p01.r, p11.r).round().clamp(0, 255),
    lerp(p00.g, p10.g, p01.g, p11.g).round().clamp(0, 255),
    lerp(p00.b, p10.b, p01.b, p11.b).round().clamp(0, 255),
  );
}

/// Mean luminance of the crop, 0–255.
double meanBrightness(img.Image crop) {
  var sum = 0.0;
  for (var y = 0; y < crop.height; y++) {
    for (var x = 0; x < crop.width; x++) {
      final p = crop.getPixel(x, y);
      sum += 0.299 * p.r + 0.587 * p.g + 0.114 * p.b;
    }
  }
  return sum / (crop.width * crop.height);
}

/// Blur estimate: variance of the Laplacian.
///
/// Computed on the aligned crop, never the source frame. Laplacian variance scales with
/// resolution, so measuring the source would silently loosen the gate on a 48 MP phone
/// and tighten it on an old one — the same face passing on one device and failing on
/// another.
double laplacianVariance(img.Image crop) {
  final grey = List<double>.filled(crop.width * crop.height, 0);
  for (var y = 0; y < crop.height; y++) {
    for (var x = 0; x < crop.width; x++) {
      final p = crop.getPixel(x, y);
      grey[y * crop.width + x] = 0.299 * p.r + 0.587 * p.g + 0.114 * p.b;
    }
  }

  final values = <double>[];
  for (var y = 1; y < crop.height - 1; y++) {
    for (var x = 1; x < crop.width - 1; x++) {
      final i = y * crop.width + x;
      values.add(
        4 * grey[i] -
            grey[i - 1] -
            grey[i + 1] -
            grey[i - crop.width] -
            grey[i + crop.width],
      );
    }
  }

  if (values.isEmpty) return 0;
  final mean = values.reduce((a, b) => a + b) / values.length;
  return values.map((v) => (v - mean) * (v - mean)).reduce((a, b) => a + b) / values.length;
}
