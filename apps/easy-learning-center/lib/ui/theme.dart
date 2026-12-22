import 'package:material_ui/material_ui.dart';

/// EASY Learning Center theme. The seed is a placeholder until the centre's
/// brand palette and logo are supplied; Material 3 roles keep contrast at
/// WCAG AA in both brightness modes.
abstract final class EasyTheme {
  static const seed = Color(0xFF1B5FAA);

  static ThemeData light() => _build(Brightness.light);
  static ThemeData dark() => _build(Brightness.dark);

  static ThemeData _build(Brightness brightness) {
    final scheme = ColorScheme.fromSeed(
      seedColor: seed,
      brightness: brightness,
    );
    return ThemeData(
      colorScheme: scheme,
      useMaterial3: true,
      visualDensity: VisualDensity.standard,
      materialTapTargetSize: MaterialTapTargetSize.padded,
      inputDecorationTheme: const InputDecorationTheme(
        border: OutlineInputBorder(),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(52)),
      ),
      cardTheme: const CardThemeData(margin: EdgeInsets.zero),
    );
  }
}
