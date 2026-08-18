import 'dart:convert';
import 'dart:io';

import 'package:facemark_mobile/src/face/fixture.dart';
import 'package:facemark_mobile/src/face/tensor.dart';
import 'package:flutter_test/flutter_test.dart';

/// Cross-stack parity, Dart side. The TypeScript twin is
/// `apps/admin/lib/face/golden.spec.ts` and asserts the same numbers.
///
/// This is the test that makes ADR-0007 real. Both stacks feed the same model file, so
/// if they build the input tensor differently then one of them is producing embeddings
/// that cannot be compared with the gallery — and nothing throws. The project has
/// already hit that twice: NHWC where the graph is NCHW, and dividing by 128 where
/// InsightFace uses 127.5.
///
/// Reads the shared config straight off disk rather than through the asset bundle, so
/// it runs in a plain Dart VM with no device and no ONNX native library.
void main() {
  Map<String, dynamic> readJson(String relative) {
    final file = File('../../packages/model-config/$relative');
    if (!file.existsSync()) {
      fail('missing ${file.path} — run from apps/mobile');
    }
    return jsonDecode(file.readAsStringSync()) as Map<String, dynamic>;
  }

  final config = readJson('preprocessing.json');
  final golden = readJson('golden/synthetic-112.json');

  final input = config['input'] as Map<String, dynamic>;
  final norm = config['normalisation'] as Map<String, dynamic>;
  final goldenTensor = golden['tensor'] as Map<String, dynamic>;

  List<double> doubles(String key) =>
      (norm[key] as List).cast<num>().map((n) => n.toDouble()).toList();

  final size = input['width'] as int;

  group('golden fixture', () {
    test('generates the documented pattern', () {
      final image = syntheticFixture(size);
      expect(image.width, size);

      // Pixel (3, 5): r = 3*7 + 5*3 = 36, g = 3*5 + 5*11 = 70, b = 3*13 + 5*2 = 49
      final p = image.getPixel(3, 5);
      expect([p.r, p.g, p.b], [36, 70, 49]);
    });

    test('coefficients match the golden file', () {
      final coefficients = golden['fixture']['coefficients'] as Map<String, dynamic>;
      expect(coefficients['r']['x'], fixtureCoefficients['r']!.x);
      expect(coefficients['r']['y'], fixtureCoefficients['r']!.y);
      expect(coefficients['g']['x'], fixtureCoefficients['g']!.x);
      expect(coefficients['b']['x'], fixtureCoefficients['b']!.x);
    });
  });

  group('preprocessing parity (ADR-0007)', () {
    final tensor = preprocessToFloat32(
      syntheticFixture(size),
      mean: doubles('mean'),
      std: doubles('std'),
      channelOrder: input['channel_order'] as String,
      layout: input['layout'] as String,
      expectedWidth: size,
      expectedHeight: input['height'] as int,
    );

    test('produces a tensor of the declared length', () {
      expect(tensor.length, goldenTensor['length']);
    });

    test('matches the golden hash produced by the TypeScript pipeline', () {
      // The load-bearing assertion. If this fails, Dart and TypeScript disagree about
      // how a face becomes numbers, and every mobile match is quietly wrong.
      expect(fnv1a32(tensor), goldenTensor['fnv1a32']);
    });

    test('matches the golden spot values', () {
      final expected = (goldenTensor['spot_values'] as List)
          .map((e) => (index: e['index'] as int, value: (e['value'] as num).toDouble()))
          .toList();
      final actual = spotValues(tensor);

      expect(actual.length, expected.length);
      for (var i = 0; i < expected.length; i++) {
        expect(actual[i].index, expected[i].index);
        expect(
          actual[i].value,
          closeTo(expected[i].value, 1e-6),
          reason: 'divergence at tensor index ${expected[i].index}',
        );
      }
    });

    test('was generated for the current model version and layout', () {
      expect(golden['model_version'], config['model_version']);
      expect(goldenTensor['layout'], input['layout']);
      expect(goldenTensor['channel_order'], input['channel_order']);
    });

    test('scales into [-1, 1]', () {
      // (0 - 127.5) / 127.5 = -1 and (255 - 127.5) / 127.5 = 1. Anything outside means
      // the mean or std is wrong — the exact bug that shipped as std = 128.
      var min = double.infinity;
      var max = double.negativeInfinity;
      for (final v in tensor) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
      expect(min, greaterThanOrEqualTo(-1));
      expect(max, lessThanOrEqualTo(1));
      expect(min, closeTo(-1, 0.01));
      expect(max, closeTo(1, 0.01));
    });

    test('rejects a crop of the wrong size rather than silently resizing', () {
      expect(
        () => preprocessToFloat32(
          syntheticFixture(96),
          mean: doubles('mean'),
          std: doubles('std'),
          channelOrder: input['channel_order'] as String,
          layout: input['layout'] as String,
          expectedWidth: size,
          expectedHeight: input['height'] as int,
        ),
        throwsArgumentError,
      );
    });
  });

  group('fnv1a32', () {
    test('is stable and 8 hex digits', () {
      final a = syntheticFixture(size);
      final t1 = preprocessToFloat32(
        a,
        mean: doubles('mean'),
        std: doubles('std'),
        channelOrder: input['channel_order'] as String,
        layout: input['layout'] as String,
        expectedWidth: size,
        expectedHeight: input['height'] as int,
      );
      expect(fnv1a32(t1), hasLength(8));
      expect(fnv1a32(t1), fnv1a32(t1));
    });

    test('changes when a single value changes', () {
      // Guards against a hash that silently ignores its input, which would make every
      // parity assertion above pass vacuously.
      final t = preprocessToFloat32(
        syntheticFixture(size),
        mean: doubles('mean'),
        std: doubles('std'),
        channelOrder: input['channel_order'] as String,
        layout: input['layout'] as String,
        expectedWidth: size,
        expectedHeight: input['height'] as int,
      );
      final before = fnv1a32(t);
      t[12345] = t[12345] + 0.5;
      expect(fnv1a32(t), isNot(before));
    });
  });
}
