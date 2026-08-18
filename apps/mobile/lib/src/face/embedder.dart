/// Embedding: aligned crop → 512-d vector, via ONNX Runtime.
///
/// Deliberately ONNX and not TFLite. This runs the *same* `w600k_mbf.onnx` file the
/// browser and the server use, so mobile↔web↔server parity (ADR-0007) is a property of
/// the build rather than something to hope for. Converting to TFLite would introduce a
/// second set of weights with its own numerical behaviour to keep in step forever.
library;

import 'dart:typed_data';

import 'package:flutter/services.dart' show rootBundle;
import 'package:image/image.dart' as img;
import 'package:onnxruntime/onnxruntime.dart';

import 'match.dart' show l2Normalise;
import 'preprocessing.dart';
import 'tensor.dart';

class Embedder {
  Embedder._(this._session, this._config);

  final OrtSession _session;
  final Preprocessing _config;

  static Embedder? _instance;
  static Future<Embedder>? _loading;

  static const String modelAsset = 'assets/models/w600k_mbf.onnx';

  /// Load once. Concurrent callers share the load rather than racing to build sessions.
  static Future<Embedder> load() {
    if (_instance != null) return Future.value(_instance);
    return _loading ??= _load();
  }

  static Future<Embedder> _load() async {
    OrtEnv.instance.init();
    final config = await Preprocessing.load();

    final Uint8List bytes;
    try {
      bytes = (await rootBundle.load(modelAsset)).buffer.asUint8List();
    } catch (cause) {
      _loading = null;
      throw StateError(
        'Could not load $modelAsset. Run `dart run tool/fetch_assets.dart` — the model '
        'weights are not committed (13 MB, non-commercial licence).',
      );
    }

    final options = OrtSessionOptions();
    final session = OrtSession.fromBuffer(bytes, options);
    return _instance = Embedder._(session, config);
  }

  String get modelVersion => _config.modelVersion;
  int get dim => _config.dim;

  /// Convert an aligned crop into the model's input tensor and run it.
  ///
  /// Returns an L2-normalised vector, so a dot product is cosine similarity.
  Future<Float32List> embed(img.Image crop) async {
    if (crop.width != _config.width || crop.height != _config.height) {
      throw ArgumentError(
        'crop is ${crop.width}x${crop.height}, model expects '
        '${_config.width}x${_config.height}',
      );
    }

    final input = _toTensor(crop);
    final shape = _config.layout == 'NCHW'
        ? [1, 3, _config.height, _config.width]
        : [1, _config.height, _config.width, 3];

    final tensor = OrtValueTensor.createTensorWithDataList(input, shape);
    final runOptions = OrtRunOptions();

    try {
      final outputs = _session.run(runOptions, {_session.inputNames.first: tensor});
      final raw = outputs.first?.value;

      final flat = _flatten(raw);
      if (flat.length != _config.dim) {
        // ADR-0005: dim is a property of the model version. A mismatch means the config
        // and the weights disagree, and every vector from here would be silently
        // incomparable with the gallery.
        throw StateError(
          'model returned ${flat.length}-d, model-config declares ${_config.dim}-d — '
          'these must agree before any template is written',
        );
      }

      for (final output in outputs) {
        output?.release();
      }
      return _config.l2Normalise ? l2Normalise(flat) : flat;
    } finally {
      tensor.release();
      runOptions.release();
    }
  }

  /// Delegates to the shared pure function, which is what the golden fixture pins.
  Float32List _toTensor(img.Image crop) => preprocessToFloat32(
    crop,
    mean: _config.mean,
    std: _config.std,
    channelOrder: _config.channelOrder,
    layout: _config.layout,
    expectedWidth: _config.width,
    expectedHeight: _config.height,
  );

  void dispose() {
    _session.release();
    OrtEnv.instance.release();
    _instance = null;
    _loading = null;
  }
}

/// ONNX Runtime hands back nested lists shaped like the output tensor.
Float32List _flatten(dynamic value) {
  final flat = <double>[];
  void walk(dynamic node) {
    if (node is num) {
      flat.add(node.toDouble());
    } else if (node is List) {
      for (final child in node) {
        walk(child);
      }
    }
  }

  walk(value);
  return Float32List.fromList(flat);
}
