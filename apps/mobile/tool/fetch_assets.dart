// Copy runtime assets into the Flutter bundle.
//
//   dart run tool/fetch_assets.dart
//
// Nothing here is committed. The model is 13 MB with a non-commercial licence, and
// preprocessing.json is *authored elsewhere* — copying it rather than duplicating it is
// what keeps mobile, web, and server reading one definition (ADR-0007).
import 'dart:io';

void main() async {
  final root = Directory.current;
  if (!File('${root.path}/pubspec.yaml').existsSync()) {
    stderr.writeln('Run from apps/mobile');
    exit(1);
  }

  final repo = Directory('${root.path}/../..').absolute.path;

  final copies = <({String label, String from, String to, bool required})>[
    (
      label: 'preprocessing.json (shared model-config)',
      from: '$repo/packages/model-config/preprocessing.json',
      to: '${root.path}/assets/config/preprocessing.json',
      required: true,
    ),
    (
      label: 'thresholds.json (shared model-config)',
      from: '$repo/packages/model-config/thresholds.json',
      to: '${root.path}/assets/config/thresholds.json',
      required: true,
    ),
    (
      label: 'w600k_mbf.onnx (13 MB, NON-COMMERCIAL)',
      from: '$repo/apps/admin/public/models/w600k_mbf.onnx',
      to: '${root.path}/assets/models/w600k_mbf.onnx',
      required: true,
    ),
  ];

  var failed = false;
  for (final c in copies) {
    final source = File(c.from);
    if (!source.existsSync()) {
      stderr.writeln('  ✗ ${c.label}\n     missing: ${c.from}');
      if (c.from.endsWith('.onnx')) {
        stderr.writeln('     run: pnpm --filter @facemark/admin fetch:model');
      }
      failed = failed || c.required;
      continue;
    }
    Directory(File(c.to).parent.path).createSync(recursive: true);
    source.copySync(c.to);
    final mb = (source.lengthSync() / 1e6).toStringAsFixed(1);
    stdout.writeln('  ✓ ${c.label} — $mb MB');
  }

  // Test fixtures are optional: the self-test falls back to the photo picker.
  final faces = Directory('/tmp/faces');
  if (faces.existsSync()) {
    final target = Directory('${root.path}/assets/test_faces')..createSync(recursive: true);
    var n = 0;
    for (final f in faces.listSync().whereType<File>()) {
      if (!RegExp(r'\.(jpe?g|png)$', caseSensitive: false).hasMatch(f.path)) continue;
      f.copySync('${target.path}/${f.uri.pathSegments.last}');
      n++;
    }
    if (n > 0) stdout.writeln('  ✓ $n self-test face fixtures');
  }

  if (failed) {
    stderr.writeln('\nSome required assets are missing.');
    exit(1);
  }
  stdout.writeln('\nAssets ready. InsightFace w600k_mbf — NON-COMMERCIAL USE ONLY.');
}
