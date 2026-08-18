/// Client for the FaceMark API.
///
/// Demo-grade auth: the token is held in memory only. A real build binds it to a
/// registered device and stores the refresh token in the Keychain/Keystore — see
/// ADR-0003 and the auth module on the server.
library;

import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import '../face/match.dart';

class ApiException implements Exception {
  ApiException(this.status, this.message);
  final int status;
  final String message;
  @override
  String toString() => 'ApiException($status): $message';
}

class GalleryResponse {
  GalleryResponse({
    required this.galleryVersion,
    required this.modelVersion,
    required this.dim,
    required this.dtype,
    required this.modelVersionAvailable,
    required this.students,
    required this.templates,
  });

  final String galleryVersion;
  final String modelVersion;
  final int? dim;
  final String? dtype;

  /// False when the section has no templates for this model version. The client must
  /// then refuse to match and fall back — never degrade to another version (ADR-0005).
  final bool modelVersionAvailable;
  final List<GalleryStudent> students;
  final List<GalleryTemplate> templates;
}

class ThresholdResponse {
  ThresholdResponse({
    required this.tAccept,
    required this.tReject,
    required this.provisional,
    required this.source,
  });
  final double tAccept;
  final double tReject;

  /// True when no eval-harness report backs these numbers. Surfaced in the UI.
  final bool provisional;
  final String source;

  Thresholds get thresholds => Thresholds(tAccept: tAccept, tReject: tReject);
}

class ApiClient {
  ApiClient({required this.baseUrl});

  final String baseUrl;
  String? _token;

  bool get isAuthenticated => _token != null;

  Map<String, String> get _headers => {
    'Content-Type': 'application/json',
    if (_token != null) 'Authorization': 'Bearer $_token',
  };

  Future<dynamic> _send(String method, String path, [Object? body]) async {
    final uri = Uri.parse('$baseUrl$path');
    final request = http.Request(method, uri)..headers.addAll(_headers);
    if (body != null) request.body = jsonEncode(body);

    final response = await http.Response.fromStream(await request.send());
    if (response.statusCode >= 400) {
      String message = response.reasonPhrase ?? 'request failed';
      try {
        final decoded = jsonDecode(response.body);
        if (decoded is Map && decoded['message'] != null) {
          message = decoded['message'] is List
              ? (decoded['message'] as List).join(', ')
              : decoded['message'].toString();
        }
      } catch (_) {
        /* keep the reason phrase */
      }
      throw ApiException(response.statusCode, message);
    }
    return response.body.isEmpty ? null : jsonDecode(response.body);
  }

  Future<void> login(String email, String password) async {
    final result = await _send('POST', '/auth/login', {
      'email': email,
      'password': password,
    });
    _token = result['accessToken'] as String;
  }

  Future<ThresholdResponse> thresholds(String modelVersion) async {
    final r = await _send('GET', '/config/thresholds/$modelVersion');
    return ThresholdResponse(
      tAccept: (r['tAccept'] as num).toDouble(),
      tReject: (r['tReject'] as num).toDouble(),
      provisional: r['provisional'] as bool,
      source: r['source'] as String,
    );
  }

  Future<GalleryResponse> gallery(String sectionId, String modelVersion) async {
    final r = await _send('GET', '/sections/$sectionId/gallery?modelVersion=$modelVersion');
    return GalleryResponse(
      galleryVersion: r['galleryVersion'] as String,
      modelVersion: r['modelVersion'] as String,
      dim: r['dim'] as int?,
      dtype: r['dtype'] as String?,
      modelVersionAvailable: r['modelVersionAvailable'] as bool,
      students: [
        for (final s in r['students'] as List)
          GalleryStudent(
            studentId: s['studentId'] as String,
            name: s['name'] as String,
            alwaysConfirm: s['alwaysConfirm'] as bool? ?? false,
          ),
      ],
      templates: [
        for (final t in r['templates'] as List)
          GalleryTemplate(
            studentId: t['studentId'] as String,
            vector: _decodeVector(t['vector'] as String),
          ),
      ],
    );
  }

  Future<void> grantConsent(String studentId) =>
      _send('POST', '/students/$studentId/consent');

  Future<void> createTemplate(
    String studentId, {
    required Float32List vector,
    required String modelVersion,
    required int dim,
  }) => _send('POST', '/students/$studentId/templates', {
    'vector': _encodeVector(vector),
    'modelVersion': modelVersion,
    'dim': dim,
    'dtype': 'float32',
  });

  Future<String> openSession({
    required String sectionId,
    required String deviceId,
  }) async {
    final r = await _send('POST', '/sessions', {
      'sectionId': sectionId,
      'deviceId': deviceId,
      'captureMode': 'GROUP',
      // The device clock is not evidence, so its provenance travels
      // with the session rather than being assumed trustworthy.
      'clock': {
        'deviceMonotonicMs': DateTime.now().millisecondsSinceEpoch % 100000000,
        'serverOffsetMs': 0,
        'offsetAgeMs': 0,
      },
    });
    return r['id'] as String;
  }

  /// Send only the students the teacher marked present. Absences are materialised
  /// server-side against the roster snapshot, attributed to the confirming teacher
  /// (ADR-0009) — the client never asserts an absence.
  Future<({int present, int absent})> confirmSession(
    String sessionId,
    List<Map<String, dynamic>> resolved,
  ) async {
    final r = await _send('POST', '/sessions/$sessionId/confirm', {'resolved': resolved});
    return (present: r['present'] as int, absent: r['absent'] as int);
  }
}

Float32List _decodeVector(String base64Value) =>
    base64Decode(base64Value).buffer.asFloat32List();

String _encodeVector(Float32List vector) =>
    base64Encode(vector.buffer.asUint8List(vector.offsetInBytes, vector.lengthInBytes));
