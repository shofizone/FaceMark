/// Crop → model input values.
///
/// Pure and free of ONNX on purpose: this is the function the golden parity fixture
/// pins, and it must run in a plain Dart VM test on this side and a plain Node test on
/// the TypeScript side. The native ONNX library is unavailable in `flutter test`, so
/// anything living inside [Embedder] could never be covered without a device.
///
/// Twin of `preprocessToFloat32` in `apps/admin/lib/face/embed.ts`.
library;

import 'dart:typed_data';

import 'package:image/image.dart' as img;

Float32List preprocessToFloat32(
  img.Image crop, {
  required List<double> mean,
  required List<double> std,
  required String channelOrder,
  required String layout,
  required int expectedWidth,
  required int expectedHeight,
}) {
  if (crop.width != expectedWidth || crop.height != expectedHeight) {
    throw ArgumentError(
      'crop is ${crop.width}x${crop.height}, model expects '
      '${expectedWidth}x$expectedHeight',
    );
  }

  final pixels = crop.width * crop.height;
  final out = Float32List(3 * pixels);
  // InsightFace reads BGR through OpenCV then swaps, so the tensor reaching the model
  // is RGB. A port that skips the swap feeds BGR and matches nobody.
  final bgr = channelOrder == 'BGR';
  final planar = layout == 'NCHW';

  var i = 0;
  for (var y = 0; y < crop.height; y++) {
    for (var x = 0; x < crop.width; x++) {
      final p = crop.getPixel(x, y);
      final c0 = (bgr ? p.b : p.r).toDouble();
      final c1 = p.g.toDouble();
      final c2 = (bgr ? p.r : p.b).toDouble();

      if (planar) {
        out[i] = (c0 - mean[0]) / std[0];
        out[pixels + i] = (c1 - mean[1]) / std[1];
        out[2 * pixels + i] = (c2 - mean[2]) / std[2];
      } else {
        out[i * 3] = (c0 - mean[0]) / std[0];
        out[i * 3 + 1] = (c1 - mean[1]) / std[1];
        out[i * 3 + 2] = (c2 - mean[2]) / std[2];
      }
      i++;
    }
  }
  return out;
}
