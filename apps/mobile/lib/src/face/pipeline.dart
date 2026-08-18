/// The capture pipeline, end to end.
///
///   image → detect → quality gate → align → 112×112 crop → embed → 512-d
///
/// Same sequence as the browser, same model, same constants. Each rejection carries a
/// specific reason, because "it didn't work" is not something an operator can act on.
library;

import 'dart:io';
import 'dart:typed_data';

import 'package:google_mlkit_face_detection/google_mlkit_face_detection.dart';
import 'package:image/image.dart' as img;

import 'align.dart';
import 'detector.dart';
import 'embedder.dart';
import 'preprocessing.dart';
import 'warp.dart';

class QualityIssue {
  const QualityIssue(this.code, this.message);
  final String code;
  final String message;
}

class CapturedFace {
  const CapturedFace({
    required this.face,
    required this.crop,
    required this.issues,
    required this.embedding,
  });

  final DetectedFace face;
  final img.Image crop;
  final List<QualityIssue> issues;

  /// Null when the face failed the gate and quality was being enforced.
  final Float32List? embedding;

  bool get passedQuality => issues.isEmpty;
}

/// Process one image file.
///
/// [enforceQuality] is on for enrollment and off for attendance. Enrollment templates
/// define the gallery forever, so a bad one poisons every future match for that student.
/// An attendance capture is a one-off, and refusing to try on a back-row face just
/// pushes work onto the teacher — a low-confidence result is more useful there, and the
/// uncertain band already handles it.
Future<List<CapturedFace>> processImageFile(
  File file, {
  bool enforceQuality = true,
}) async {
  final bytes = await file.readAsBytes();
  final decoded = img.decodeImage(bytes);
  if (decoded == null) throw ArgumentError('could not decode ${file.path}');

  final faces = await FaceDetectorService.instance.detect(
    InputImage.fromFilePath(file.path),
  );
  return _process(decoded, faces, enforceQuality: enforceQuality);
}

Future<List<CapturedFace>> _process(
  img.Image source,
  List<DetectedFace> faces, {
  required bool enforceQuality,
}) async {
  final config = await Preprocessing.load();
  final embedder = await Embedder.load();
  final reference = config.referenceLandmarks;
  final results = <CapturedFace>[];

  for (final face in faces) {
    final img.Image crop;
    try {
      crop = warpToCrop(
        source,
        estimateSimilarity(face.landmarks, reference),
        config.width,
      );
    } on DegenerateLandmarksError {
      // Skip rather than embed a garbage crop the rest of the pipeline would trust.
      continue;
    }

    final issues = assessQuality(face, crop, config);
    final shouldEmbed = issues.isEmpty || !enforceQuality;

    results.add(
      CapturedFace(
        face: face,
        crop: crop,
        issues: issues,
        embedding: shouldEmbed ? await embedder.embed(crop) : null,
      ),
    );
  }

  return results;
}

/// Capture quality gates, evaluated at capture time so the operator can fix the problem
/// while the subject is still standing there.
List<QualityIssue> assessQuality(
  DetectedFace face,
  img.Image crop,
  Preprocessing config,
) {
  final issues = <QualityIssue>[];

  if (face.boundingBox.height < config.gate('min_face_height_px')) {
    issues.add(
      QualityIssue(
        'face_too_small',
        'Face is ${face.boundingBox.height.round()}px tall, needs '
            '${config.gate('min_face_height_px').round()}px — move closer.',
      ),
    );
  }
  if (face.yawDeg.abs() > config.gate('max_yaw_deg')) {
    issues.add(const QualityIssue('yaw_too_large', 'Turn to face the camera directly.'));
  }
  if (face.pitchDeg.abs() > config.gate('max_pitch_deg')) {
    issues.add(
      const QualityIssue('pitch_too_large', 'Level your chin — looking too far up or down.'),
    );
  }
  if (face.rollDeg.abs() > config.gate('max_roll_deg')) {
    issues.add(const QualityIssue('roll_too_large', 'Straighten your head — it is tilted.'));
  }
  if (face.eyeOpenProbability < config.gate('min_eye_open_probability')) {
    issues.add(const QualityIssue('eyes_closed', 'Eyes appear closed — hold still and retry.'));
  }

  final brightness = meanBrightness(crop);
  if (brightness < config.gate('min_brightness')) {
    issues.add(const QualityIssue('too_dark', 'Too dark — find better lighting.'));
  }
  if (brightness > config.gate('max_brightness')) {
    issues.add(
      const QualityIssue('too_bright', 'Overexposed — move away from the light behind you.'),
    );
  }
  if (laplacianVariance(crop) < config.gate('min_laplacian_variance')) {
    issues.add(const QualityIssue('too_blurry', 'Blurry — hold the phone steady.'));
  }

  return issues;
}
