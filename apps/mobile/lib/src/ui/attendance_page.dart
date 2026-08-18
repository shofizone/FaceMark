import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../api/client.dart';
import '../face/embedder.dart';
import '../face/match.dart';
import '../face/pipeline.dart';

/// Demo configuration. Overridable at build time:
///   flutter run --dart-define=API_URL=http://192.168.1.5:3001/api/v1
///
/// Note the default is a LAN-reachable placeholder rather than localhost: a phone's
/// localhost is the phone, so the most common first failure is the app trying to reach
/// itself. The UI says so explicitly when the call fails.
const _apiUrl = String.fromEnvironment(
  'API_URL',
  defaultValue: 'http://localhost:3001/api/v1',
);
const _sectionId = String.fromEnvironment(
  'SECTION_ID',
  defaultValue: '00000000-0000-4000-8000-000000000010',
);
const _deviceId = String.fromEnvironment(
  'DEVICE_ID',
  defaultValue: '00000000-0000-4000-8000-000000000020',
);
const _email = String.fromEnvironment('EMAIL', defaultValue: 'admin@facemark.test');
const _password = String.fromEnvironment('PASSWORD', defaultValue: 'devpassword123');

class _Row {
  _Row({required this.student});
  final GalleryStudent student;

  FaceState? state;
  double? score;
  bool present = false;

  /// True once the teacher has changed this row — it stops being an AUTO_MATCH.
  bool overridden = false;
  String? forcedReason;
}

class AttendancePage extends StatefulWidget {
  const AttendancePage({super.key});

  @override
  State<AttendancePage> createState() => _AttendancePageState();
}

class _AttendancePageState extends State<AttendancePage> {
  final _api = ApiClient(baseUrl: _apiUrl);

  GalleryResponse? _gallery;
  ThresholdResponse? _thresholds;
  List<_Row> _rows = [];
  int _unknownFaces = 0;
  bool _busy = true;
  String? _error;
  String? _result;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final embedder = await Embedder.load();
      await _api.login(_email, _password);

      final gallery = await _api.gallery(_sectionId, embedder.modelVersion);
      final thresholds = await _api.thresholds(embedder.modelVersion);

      setState(() {
        _gallery = gallery;
        _thresholds = thresholds;
        _rows = gallery.students.map((s) => _Row(student: s)).toList();
      });
    } catch (error) {
      setState(() {
        _error = error is ApiException && error.status == 0
            ? '$error'
            : 'Could not reach the API at $_apiUrl.\n\n'
                  'If this is a phone, localhost means the phone itself — rerun with '
                  '--dart-define=API_URL=http://<your-mac-ip>:3001/api/v1\n\n$error';
      });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _capture(ImageSource source) async {
    final gallery = _gallery;
    final thresholds = _thresholds;
    if (gallery == null || thresholds == null) return;

    // ADR-0005: a client whose model has no matching gallery refuses to match. There
    // is no "close enough" across model versions.
    if (!gallery.modelVersionAvailable) {
      setState(() {
        _error =
            'No templates for model ${gallery.modelVersion} in this section. '
            'Enroll someone in the web app first — the client cannot match at all.';
      });
      return;
    }

    final picked = await ImagePicker().pickImage(source: source, imageQuality: 100);
    if (picked == null) return;

    setState(() {
      _busy = true;
      _error = null;
      _result = null;
    });

    try {
      // Attendance does NOT enforce the quality gate — a back-row face is worth a
      // low-confidence attempt, and the uncertain band already routes it to review.
      final faces = await processImageFile(File(picked.path), enforceQuality: false);
      final embeddings = <Float32List>[
        for (final f in faces)
          if (f.embedding != null) f.embedding!,
      ];

      final decisions = decideGroup(
        embeddings,
        gallery.students,
        gallery.templates,
        thresholds.thresholds,
      );

      setState(() {
        _unknownFaces = decisions.where((d) => d.state == FaceState.unknown).length;
        for (final row in _rows) {
          final decision = decisions
              .where((d) => d.studentId == row.student.studentId)
              .firstOrNull;
          if (decision == null) continue;
          row.state = decision.state;
          row.score = decision.score;
          row.forcedReason = decision.forcedReason;
          row.overridden = false;
          // Only a confident match is pre-filled present. Uncertain stays as it was —
          // the draft never guesses in its own favour.
          if (decision.state == FaceState.matched) row.present = true;
        }
      });
    } catch (error) {
      setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _confirm() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final sessionId = await _api.openSession(
        sectionId: _sectionId,
        deviceId: _deviceId,
      );

      final resolved = [
        for (final row in _rows.where((r) => r.present))
          () {
            final auto = row.state == FaceState.matched && !row.overridden;
            return <String, dynamic>{
              'recordId': _uuidV4(),
              'studentId': row.student.studentId,
              'status': 'PRESENT',
              'decisionSource': auto ? 'AUTO_MATCH' : 'TEACHER_OVERRIDE',
              'confidence': auto ? double.parse(row.score!.toStringAsFixed(5)) : null,
            };
          }(),
      ];

      final outcome = await _api.confirmSession(sessionId, resolved);
      setState(
        () => _result = 'Saved — ${outcome.present} present, ${outcome.absent} absent.',
      );
    } catch (error) {
      setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final matched = _rows.where((r) => r.state == FaceState.matched).length;
    final uncertain = _rows.where((r) => r.state == FaceState.uncertain).length;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Take attendance'),
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(24),
          child: Padding(
            padding: const EdgeInsets.only(left: 16, bottom: 8),
            child: Align(
              alignment: Alignment.centerLeft,
              child: Text(
                '$matched matched · $uncertain need your eyes · $_unknownFaces not recognised',
                style: const TextStyle(fontSize: 12, color: Color(0xFF9CA3AF)),
              ),
            ),
          ),
        ),
      ),
      floatingActionButton: _rows.isEmpty
          ? null
          : FloatingActionButton.extended(
              onPressed: _busy ? null : _confirm,
              icon: const Icon(Icons.check),
              label: const Text('Confirm'),
            ),
      body: Column(
        children: [
          if (_busy) const LinearProgressIndicator(),
          Padding(
            padding: const EdgeInsets.all(16),
            child: Row(
              children: [
                FilledButton.icon(
                  onPressed: _busy ? null : () => _capture(ImageSource.camera),
                  icon: const Icon(Icons.photo_camera_outlined, size: 18),
                  label: const Text('Capture room'),
                ),
                const SizedBox(width: 12),
                OutlinedButton.icon(
                  onPressed: _busy ? null : () => _capture(ImageSource.gallery),
                  icon: const Icon(Icons.image_outlined, size: 18),
                  label: const Text('From photos'),
                ),
              ],
            ),
          ),

          if (_thresholds?.provisional ?? false)
            _Banner(
              tone: _Tone.warn,
              text:
                  'Provisional thresholds. ${_thresholds!.source}. Real values come '
                  'from an eval-harness report — good enough to demonstrate the '
                  'behaviour, not to trust.',
            ),
          if (_error != null) _Banner(tone: _Tone.error, text: _error!),
          if (_result != null) _Banner(tone: _Tone.ok, text: _result!),

          Expanded(
            child: ListView.separated(
              itemCount: _rows.length,
              separatorBuilder: (_, _) => const Divider(height: 1, color: Color(0xFF262626)),
              itemBuilder: (context, i) => _buildRow(_rows[i]),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildRow(_Row row) {
    final (label, tint) = switch (row.state) {
      FaceState.matched => ('Matched', const Color(0x1410B981)),
      FaceState.uncertain => ('Needs review', const Color(0x26F59E0B)),
      FaceState.unknown => ('Not found', Colors.transparent),
      null => ('Not captured', Colors.transparent),
    };

    return Container(
      color: tint,
      child: ListTile(
        title: Text(row.student.name, style: const TextStyle(fontSize: 14)),
        subtitle: Text(
          row.score == null
              ? label
              : '$label · ${row.score!.toStringAsFixed(3)}'
                    '${row.forcedReason == 'always_confirm' ? ' · lookalike — always confirm' : ''}',
          style: const TextStyle(fontSize: 12, color: Color(0xFF9CA3AF)),
        ),
        trailing: FilledButton.tonal(
          onPressed: () => setState(() {
            row.present = !row.present;
            row.overridden = true;
          }),
          style: FilledButton.styleFrom(
            backgroundColor: row.present ? const Color(0xFF047857) : const Color(0xFF1F2937),
            foregroundColor: row.present ? Colors.white : const Color(0xFF9CA3AF),
            minimumSize: const Size(88, 34),
          ),
          child: Text(row.present ? 'Present' : 'Absent', style: const TextStyle(fontSize: 12)),
        ),
      ),
    );
  }
}

enum _Tone { ok, warn, error }

class _Banner extends StatelessWidget {
  const _Banner({required this.tone, required this.text});
  final _Tone tone;
  final String text;

  @override
  Widget build(BuildContext context) {
    final (bg, border, fg) = switch (tone) {
      _Tone.ok => (const Color(0xFF052E16), const Color(0xFF166534), const Color(0xFF86EFAC)),
      _Tone.warn => (const Color(0xFF422006), const Color(0xFF854D0E), const Color(0xFFFCD34D)),
      _Tone.error => (const Color(0xFF450A0A), const Color(0xFF991B1B), const Color(0xFFFCA5A5)),
    };

    return Container(
      width: double.infinity,
      margin: const EdgeInsets.fromLTRB(16, 0, 16, 12),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: bg,
        border: Border.all(color: border),
        borderRadius: BorderRadius.circular(8),
      ),
      child: Text(text, style: TextStyle(fontSize: 12, color: fg, height: 1.4)),
    );
  }
}

final _random = math.Random.secure();

/// UUIDv4 for client-generated record ids, which is what makes the upload idempotent
/// (ADR-0004).
///
/// Uses a CSPRNG rather than the clock. Every record in a session is generated inside
/// the same tick, so a timestamp-derived id would collide — and colliding ids are worse
/// than useless here: the server upserts on this value, so two students could silently
/// collapse into one attendance record.
String _uuidV4() {
  final bytes = List<int>.generate(16, (_) => _random.nextInt(256));
  bytes[6] = (bytes[6] & 0x0F) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3F) | 0x80; // variant 1

  final hex = bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
  return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}'
      '-${hex.substring(16, 20)}-${hex.substring(20, 32)}';
}
