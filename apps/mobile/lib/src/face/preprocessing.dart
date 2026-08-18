/// Preprocessing constants, loaded from the shared `model-config` package.
///
/// Never transcribed into Dart. This app, the browser, and the server all read the same
/// JSON file, because a constant copied into three languages is a constant that will
/// drift — and drift here is invisible: matching just gets worse. ADR-0007.
library;

import 'dart:convert';

import 'package:flutter/services.dart' show rootBundle;

import 'align.dart';

class Preprocessing {
  Preprocessing._(this._json);

  final Map<String, dynamic> _json;

  static Preprocessing? _instance;

  /// The asset is copied from `packages/model-config/preprocessing.json` at build
  /// time by `tool/fetch_assets.dart`, so there is exactly one authored copy.
  static Future<Preprocessing> load() async {
    if (_instance != null) return _instance!;
    final raw = await rootBundle.loadString('assets/config/preprocessing.json');
    final parsed = jsonDecode(raw) as Map<String, dynamic>;

    if (parsed['status'] != 'VERIFIED') {
      throw StateError(
        'model-config status is "${parsed['status']}", not VERIFIED. Embeddings '
        'produced with unverified preprocessing cannot be compared with the gallery.',
      );
    }
    return _instance = Preprocessing._(parsed);
  }

  Map<String, dynamic> get _input => _json['input'] as Map<String, dynamic>;
  Map<String, dynamic> get _norm => _json['normalisation'] as Map<String, dynamic>;
  Map<String, dynamic> get _align => _json['alignment'] as Map<String, dynamic>;
  Map<String, dynamic> get _output => _json['output'] as Map<String, dynamic>;
  Map<String, dynamic> get _gates => _json['quality_gates'] as Map<String, dynamic>;

  String get modelVersion => _json['model_version'] as String;
  int get width => _input['width'] as int;
  int get height => _input['height'] as int;

  /// "RGB" or "BGR". The classic parity bug — InsightFace's reference code reads BGR
  /// via OpenCV, so a port that feeds RGB gets plausible embeddings that match nobody.
  String get channelOrder => _input['channel_order'] as String;

  /// "NCHW" or "NHWC".
  String get layout => _input['layout'] as String;

  List<double> get mean => (_norm['mean'] as List).cast<num>().map((n) => n.toDouble()).toList();
  List<double> get std => (_norm['std'] as List).cast<num>().map((n) => n.toDouble()).toList();

  int get dim => _output['dim'] as int;
  bool get l2Normalise => _output['l2_normalise'] as bool;

  /// ArcFace reference geometry: where the five landmarks must land in the crop.
  List<Point> get referenceLandmarks => (_align['reference_landmarks'] as List)
      .map((p) => Point((p[0] as num).toDouble(), (p[1] as num).toDouble()))
      .toList();

  double gate(String key) => (_gates[key] as num).toDouble();
}
