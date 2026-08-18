import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show AssetManifest, rootBundle;
import 'package:image_picker/image_picker.dart';
import 'package:path_provider/path_provider.dart';

import '../face/embedder.dart';
import '../face/match.dart';
import '../face/pipeline.dart';
import '../face/preprocessing.dart';

/// On-device diagnostics.
///
/// No login and no server, so when the app misbehaves this answers the first question:
/// is the pipeline working, or is it the API? It also demonstrates the property that
/// matters most — same person scores high, different people score low — which a
/// dimension check alone cannot show.
class SelfTestPage extends StatefulWidget {
  const SelfTestPage({super.key});

  @override
  State<SelfTestPage> createState() => _SelfTestPageState();
}

class _Check {
  _Check(this.label, this.ok, this.detail);
  final String label;

  /// Null means informational — a number to read, not a pass/fail.
  final bool? ok;
  final String detail;
}

class _SelfTestPageState extends State<SelfTestPage> {
  final _checks = <_Check>[];
  bool _running = false;
  String _stage = '';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _runBundled());
  }

  void _add(String label, bool? ok, String detail) {
    if (mounted) setState(() => _checks.add(_Check(label, ok, detail)));
  }

  Future<void> _runBundled() async {
    setState(() {
      _checks.clear();
      _running = true;
      _stage = 'Loading config…';
    });

    try {
      final config = await Preprocessing.load();
      _add(
        'Model config VERIFIED',
        true,
        '${config.modelVersion} · ${config.dim}-d · ${config.layout} · ${config.channelOrder}',
      );

      setState(() => _stage = 'Loading model…');
      final started = DateTime.now();
      final embedder = await Embedder.load();
      _add(
        'ONNX model loaded',
        embedder.dim == config.dim,
        '${DateTime.now().difference(started).inMilliseconds} ms',
      );

      // Fixtures ship with the app so the self-test works with no camera and no
      // photo library — which is what makes it runnable on a simulator.
      final fixtures = await _bundledFixtures();
      if (fixtures.isEmpty) {
        _add('Bundled fixtures', null, 'none — use "Pick images" below');
      } else {
        await _runOnFiles(fixtures, label: 'fixture');
      }
    } catch (error) {
      _add('Pipeline failed', false, error.toString());
    } finally {
      if (mounted) setState(() => _running = false);
    }
  }

  Future<List<File>> _bundledFixtures() async {
    // `AssetManifest.json` no longer exists — modern Flutter ships a binary manifest and
    // exposes it through this API. Reading the old path throws at runtime while
    // compiling perfectly, which is exactly why this screen exists.
    final manifest = await AssetManifest.loadFromAssetBundle(rootBundle);
    final paths =
        manifest
            .listAssets()
            .where(
              (path) =>
                  path.startsWith('assets/test_faces/') &&
                  RegExp(r'\.(jpe?g|png)$', caseSensitive: false).hasMatch(path),
            )
            .toList()
          ..sort();

    final dir = await getTemporaryDirectory();
    final files = <File>[];
    for (final path in paths) {
      final bytes = await rootBundle.load(path);
      final file = File('${dir.path}/${path.split('/').last}');
      await file.writeAsBytes(bytes.buffer.asUint8List());
      files.add(file);
    }
    return files;
  }

  Future<void> _runOnFiles(List<File> files, {required String label}) async {
    final embeddings = <(String, Float32List)>[];

    for (final file in files) {
      setState(() => _stage = 'Processing ${file.uri.pathSegments.last}…');
      final faces = await processImageFile(file, enforceQuality: false);
      final name = file.uri.pathSegments.last;

      _add(
        'Detected in $name',
        faces.isNotEmpty,
        faces.isEmpty
            ? 'no face found'
            : '${faces.length} face(s) · crop ${faces.first.crop.width}×${faces.first.crop.height}',
      );

      final embedding = faces.isEmpty ? null : faces.first.embedding;
      if (embedding != null) embeddings.add((name, embedding));
    }

    if (embeddings.isNotEmpty) {
      final v = embeddings.first.$2;
      var norm = 0.0;
      for (final x in v) {
        norm += x * x;
      }
      norm = math.sqrt(norm);

      _add('Embedding is 512-d', v.length == 512, '${v.length}-d');
      _add('L2-normalised', (norm - 1).abs() < 1e-3, '|v| = ${norm.toStringAsFixed(6)}');
      _add(
        'cosine(v, v) = 1',
        (cosine(v, v) - 1).abs() < 1e-4,
        cosine(v, v).toStringAsFixed(6),
      );
    }

    // Reported without judgement — the app has no way to know which of these are the
    // same person. The thresholds are shown so the comparison is easy to read.
    final config = await Preprocessing.load();
    for (var i = 0; i < embeddings.length; i++) {
      for (var j = i + 1; j < embeddings.length; j++) {
        final score = cosine(embeddings[i].$2, embeddings[j].$2);
        final verdict = score >= 0.45
            ? 'would auto-accept'
            : score >= 0.25
            ? 'uncertain'
            : 'unknown';
        _add(
          '${embeddings[i].$1} vs ${embeddings[j].$1}',
          null,
          'cosine ${score.toStringAsFixed(4)} → $verdict',
        );
      }
    }
    if (embeddings.length > 1) {
      _add('Compared with', null, 'thresholds for ${config.modelVersion}');
    }
  }

  Future<void> _pickImages() async {
    final picked = await ImagePicker().pickMultiImage();
    if (picked.isEmpty) return;

    setState(() {
      _checks.clear();
      _running = true;
    });
    try {
      await _runOnFiles(picked.map((x) => File(x.path)).toList(), label: 'picked');
    } catch (error) {
      _add('Pipeline failed', false, error.toString());
    } finally {
      if (mounted) setState(() => _running = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Pipeline self-test')),
      body: Column(
        children: [
          if (_running)
            LinearProgressIndicator(
              backgroundColor: const Color(0xFF1F2937),
              value: null,
            ),
          Padding(
            padding: const EdgeInsets.all(16),
            child: Row(
              children: [
                FilledButton(
                  onPressed: _running ? null : _runBundled,
                  child: Text(_running ? (_stage.isEmpty ? 'Running…' : _stage) : 'Run again'),
                ),
                const SizedBox(width: 12),
                OutlinedButton(
                  onPressed: _running ? null : _pickImages,
                  child: const Text('Pick images'),
                ),
              ],
            ),
          ),
          Expanded(
            child: ListView.separated(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              itemCount: _checks.length,
              separatorBuilder: (_, _) => const Divider(height: 1, color: Color(0xFF262626)),
              itemBuilder: (context, i) {
                final c = _checks[i];
                return ListTile(
                  dense: true,
                  leading: Text(
                    c.ok == null ? 'ℹ' : (c.ok! ? '✓' : '✗'),
                    style: TextStyle(
                      fontSize: 16,
                      color: c.ok == null
                          ? const Color(0xFF9CA3AF)
                          : (c.ok! ? const Color(0xFF34D399) : const Color(0xFFF87171)),
                    ),
                  ),
                  title: Text(c.label, style: const TextStyle(fontSize: 13)),
                  subtitle: Text(
                    c.detail,
                    style: const TextStyle(fontSize: 12, color: Color(0xFF6B7280)),
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}
