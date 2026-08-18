import 'package:flutter/material.dart';

import 'src/ui/home_page.dart';

void main() {
  runApp(const FaceMarkApp());
}

class FaceMarkApp extends StatelessWidget {
  const FaceMarkApp({super.key});

  @override
  Widget build(BuildContext context) {
    final scheme = ColorScheme.fromSeed(
      seedColor: const Color(0xFF10B981),
      brightness: Brightness.dark,
    );

    return MaterialApp(
      title: 'FaceMark',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: scheme,
        useMaterial3: true,
        scaffoldBackgroundColor: const Color(0xFF0A0A0A),
        cardTheme: CardThemeData(
          color: const Color(0xFF141414),
          elevation: 0,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
            side: const BorderSide(color: Color(0xFF262626)),
          ),
        ),
      ),
      home: const HomePage(),
    );
  }
}
