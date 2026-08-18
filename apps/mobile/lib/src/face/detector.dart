/// Face detection via ML Kit.
///
/// ML Kit returns exactly the five landmarks ArcFace alignment needs, plus Euler angles
/// and eye-open probabilities — so the quality gate comes free with the detector rather
/// than needing a second model. That is why it was chosen over a bespoke detector.
library;

import 'package:google_mlkit_face_detection/google_mlkit_face_detection.dart';

import 'align.dart';

class DetectedFace {
  const DetectedFace({
    required this.landmarks,
    required this.boundingBox,
    required this.yawDeg,
    required this.pitchDeg,
    required this.rollDeg,
    required this.eyeOpenProbability,
  });

  /// The 5 ArcFace points, ordered [eyeL, eyeR, nose, mouthL, mouthR] by image x.
  final List<Point> landmarks;
  final ({double left, double top, double width, double height}) boundingBox;
  final double yawDeg;
  final double pitchDeg;
  final double rollDeg;
  final double eyeOpenProbability;
}

class FaceDetectorService {
  FaceDetectorService._(this._detector);

  final FaceDetector _detector;
  static FaceDetectorService? _instance;

  static FaceDetectorService get instance {
    return _instance ??= FaceDetectorService._(
      FaceDetector(
        options: FaceDetectorOptions(
          // Landmarks give the 5 alignment points; classification gives eye-open
          // probability. `accurate` because a still photo is not a video frame — we can
          // afford the extra milliseconds and a missed back-row face costs a teacher tap.
          enableLandmarks: true,
          enableClassification: true,
          performanceMode: FaceDetectorMode.accurate,
          minFaceSize: 0.05,
        ),
      ),
    );
  }

  Future<List<DetectedFace>> detect(InputImage image) async {
    final faces = await _detector.processImage(image);
    return faces.map(_convert).whereType<DetectedFace>().toList();
  }

  Future<void> dispose() async {
    await _detector.close();
    _instance = null;
  }
}

DetectedFace? _convert(Face face) {
  final leftEye = face.landmarks[FaceLandmarkType.leftEye]?.position;
  final rightEye = face.landmarks[FaceLandmarkType.rightEye]?.position;
  final nose = face.landmarks[FaceLandmarkType.noseBase]?.position;
  final mouthLeft = face.landmarks[FaceLandmarkType.leftMouth]?.position;
  final mouthRight = face.landmarks[FaceLandmarkType.rightMouth]?.position;

  if (leftEye == null ||
      rightEye == null ||
      nose == null ||
      mouthLeft == null ||
      mouthRight == null) {
    // A face without all five points cannot be aligned. Dropping it beats aligning
    // against a guess and embedding the result as if it were sound.
    return null;
  }

  Point pt(dynamic p) => Point(p.x.toDouble(), p.y.toDouble());

  // Order the paired points by image x rather than trusting a naming convention. ML Kit
  // names landmarks from the subject's perspective while ArcFace's reference geometry
  // is in image coordinates, so hardcoding either mapping is a coin flip that silently
  // mirrors every crop if it lands wrong. The browser pipeline does the same.
  final eyes = [pt(leftEye), pt(rightEye)]..sort((a, b) => a.x.compareTo(b.x));
  final mouth = [pt(mouthLeft), pt(mouthRight)]..sort((a, b) => a.x.compareTo(b.x));

  // ML Kit reports the more-closed eye implicitly; take the minimum so a wink fails.
  final leftOpen = face.leftEyeOpenProbability;
  final rightOpen = face.rightEyeOpenProbability;
  final eyeOpen = (leftOpen == null && rightOpen == null)
      ? 1.0
      : [leftOpen ?? 1.0, rightOpen ?? 1.0].reduce((a, b) => a < b ? a : b);

  return DetectedFace(
    landmarks: [eyes[0], eyes[1], pt(nose), mouth[0], mouth[1]],
    boundingBox: (
      left: face.boundingBox.left,
      top: face.boundingBox.top,
      width: face.boundingBox.width,
      height: face.boundingBox.height,
    ),
    yawDeg: face.headEulerAngleY ?? 0,
    pitchDeg: face.headEulerAngleX ?? 0,
    rollDeg: face.headEulerAngleZ ?? 0,
    eyeOpenProbability: eyeOpen,
  );
}
