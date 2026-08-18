import 'package:flutter/material.dart';

import 'attendance_page.dart';
import 'selftest_page.dart';

class HomePage extends StatelessWidget {
  const HomePage({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('FaceMark'),
        actions: const [
          Padding(
            padding: EdgeInsets.only(right: 16),
            child: Center(child: _DemoBadge()),
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(
            'The system drafts.\nThe teacher confirms.',
            style: Theme.of(context).textTheme.headlineSmall,
          ),
          const SizedBox(height: 12),
          const Text(
            'Faces are detected, aligned and embedded on this device. No photograph '
            'is ever uploaded — only the resulting vectors, and only for students who '
            'have consented.',
            style: TextStyle(color: Color(0xFF9CA3AF), height: 1.5),
          ),
          const SizedBox(height: 24),

          _NavCard(
            title: 'Take attendance',
            subtitle:
                'Photograph the room, get a draft roster, fix anything wrong, confirm.',
            icon: Icons.groups_outlined,
            onTap: () => Navigator.of(context).push(
              MaterialPageRoute<void>(builder: (_) => const AttendancePage()),
            ),
          ),
          const SizedBox(height: 12),
          _NavCard(
            title: 'Pipeline self-test',
            subtitle:
                'No login, no server. Checks the model loads and embeddings behave — '
                'run this first when something looks wrong.',
            icon: Icons.biotech_outlined,
            onTap: () => Navigator.of(context).push(
              MaterialPageRoute<void>(builder: (_) => const SelfTestPage()),
            ),
          ),

          const SizedBox(height: 28),
          const _Explainer(),
        ],
      ),
    );
  }
}

class _DemoBadge extends StatelessWidget {
  const _DemoBadge();

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: const Color(0xFF422006),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: const Color(0xFF854D0E)),
      ),
      child: const Text(
        'Demo',
        style: TextStyle(fontSize: 11, color: Color(0xFFFCD34D)),
      ),
    );
  }
}

class _NavCard extends StatelessWidget {
  const _NavCard({
    required this.title,
    required this.subtitle,
    required this.icon,
    required this.onTap,
  });

  final String title;
  final String subtitle;
  final IconData icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Card(
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Row(
            children: [
              Icon(icon, size: 28, color: const Color(0xFF34D399)),
              const SizedBox(width: 16),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title, style: const TextStyle(fontWeight: FontWeight.w600)),
                    const SizedBox(height: 4),
                    Text(
                      subtitle,
                      style: const TextStyle(fontSize: 13, color: Color(0xFF9CA3AF)),
                    ),
                  ],
                ),
              ),
              const Icon(Icons.chevron_right, color: Color(0xFF6B7280)),
            ],
          ),
        ),
      ),
    );
  }
}

class _Explainer extends StatelessWidget {
  const _Explainer();

  @override
  Widget build(BuildContext context) {
    const items = [
      (
        'Amber rows are the point.',
        'Scores between two thresholds are uncertain and come to you. One threshold '
            'would turn those into confident, silent mistakes.',
      ),
      (
        'Point it at someone unenrolled.',
        'They come back "not recognised", not marked present as the nearest student. '
            'The assignment step is allowed to decline.',
      ),
      (
        'Nothing is saved until you confirm.',
        'Absences are written explicitly and attributed to you — never inferred from '
            'a missing row.',
      ),
    ];

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Three things worth watching for',
              style: TextStyle(fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 12),
            for (final (title, body) in items) ...[
              Text(title, style: const TextStyle(fontSize: 13)),
              const SizedBox(height: 2),
              Text(
                body,
                style: const TextStyle(fontSize: 13, color: Color(0xFF9CA3AF), height: 1.4),
              ),
              const SizedBox(height: 12),
            ],
          ],
        ),
      ),
    );
  }
}
