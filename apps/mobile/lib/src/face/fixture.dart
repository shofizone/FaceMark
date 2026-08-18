/// The deterministic synthetic fixture used for cross-stack parity.
///
/// Twin of `apps/admin/lib/face/fixture.ts`. Not a face — an arithmetic pattern, so it
/// pins the parts that actually diverge between implementations (channel order, tensor
/// layout, normalisation) without putting biometric data in the repository
/// (CLAUDE.md rule 1).
library;

import 'dart:typed_data';

import 'package:image/image.dart' as img;

/// Per-channel coefficients.
///
/// Deliberately different for each channel: against a grey or symmetric pattern an
/// RGB/BGR swap cancels out and the fixture proves nothing.
const fixtureCoefficients = {
  'r': (x: 7, y: 3),
  'g': (x: 5, y: 11),
  'b': (x: 13, y: 2),
};

/// Generate the fixture image at the given size.
img.Image syntheticFixture(int size) {
  final image = img.Image(width: size, height: size, numChannels: 3);
  for (var y = 0; y < size; y++) {
    for (var x = 0; x < size; x++) {
      image.setPixelRgb(
        x,
        y,
        (x * 7 + y * 3) % 256,
        (x * 5 + y * 11) % 256,
        (x * 13 + y * 2) % 256,
      );
    }
  }
  return image;
}

/// FNV-1a over the float32 bytes.
///
/// A hash rather than 37,632 stored numbers: exact, tiny, and it fails loudly on any
/// divergence. Must produce byte-identical output to the TypeScript implementation,
/// which means matching its little-endian float32 layout and 32-bit wraparound exactly.
String fnv1a32(Float32List values) {
  final bytes = Uint8List.view(
    values.buffer,
    values.offsetInBytes,
    values.lengthInBytes,
  );

  var hash = 0x811c9dc5;
  for (final byte in bytes) {
    hash ^= byte;
    // Dart ints are 64-bit, so the 32-bit multiply must be masked back down or the
    // hash diverges from JavaScript's Math.imul after the first overflow.
    hash = (hash * 0x01000193) & 0xFFFFFFFF;
  }
  return hash.toRadixString(16).padLeft(8, '0');
}

/// Spot values, so a failure says *where* the tensors diverge rather than just *that*.
List<({int index, double value})> spotValues(Float32List values) {
  const indices = [0, 1, 2, 1000, 12544, 12545, 25088, 25089];
  final all = [...indices, values.length - 1];
  return [
    for (final i in all)
      if (i >= 0 && i < values.length)
        (index: i, value: double.parse(values[i].toStringAsFixed(6))),
  ];
}
