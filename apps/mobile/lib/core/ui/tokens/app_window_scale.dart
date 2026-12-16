import 'dart:math' as math;

import 'package:flutter/widgets.dart';

/// Window text sizing. Text keeps one size at every window width, as on
/// tuturuuu.com: wider windows get more room, not larger type. Only the
/// platform and the Appearance text size scale it.
abstract final class AppWindowScale {
  static const double _maxTextScale = 2;

  /// The window's own text factor: 1 at every [width].
  static double textFactor(double width) => 1;

  /// Multiplies the platform's per-size result by the window and user
  /// factors, capping the combined result at twice the unscaled font size.
  static TextScaler textScaler({
    required double width,
    required double userFactor,
    required TextScaler platform,
  }) => _WindowTextScaler(platform, textFactor(width) * userFactor);
}

class _WindowTextScaler extends TextScaler {
  const _WindowTextScaler(this.platform, this.factor);

  final TextScaler platform;
  final double factor;

  @override
  double scale(double fontSize) => math.min(
    platform.scale(fontSize) * factor,
    fontSize * AppWindowScale._maxTextScale,
  );

  @override
  double get textScaleFactor => scale(1);

  @override
  bool operator ==(Object other) =>
      other is _WindowTextScaler &&
      other.platform == platform &&
      other.factor == factor;

  @override
  int get hashCode => Object.hash(platform, factor);
}
