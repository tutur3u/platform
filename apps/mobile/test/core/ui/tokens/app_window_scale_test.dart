import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/ui/tokens/app_window_scale.dart';

class _SizeDependentScaler extends TextScaler {
  const _SizeDependentScaler();

  @override
  double scale(double fontSize) => fontSize * (fontSize <= 16 ? 1.5 : 1.1);

  @override
  double get textScaleFactor => 1.5;
}

void main() {
  test('text keeps one size at every window width', () {
    for (final width in <double>[
      360,
      599.9,
      600,
      839.9,
      840,
      1440,
      1680,
      2560,
    ]) {
      expect(AppWindowScale.textFactor(width), 1, reason: '$width');
    }
  });

  test('window and user factors preserve per-font platform scaling', () {
    final scaler = AppWindowScale.textScaler(
      width: 1440,
      userFactor: 1.1,
      platform: const _SizeDependentScaler(),
    );

    expect(scaler.scale(16), closeTo(26.4, 0.001));
    expect(scaler.scale(24), closeTo(29.04, 0.001));
  });

  test('the cap applies to the combined factor at each font size', () {
    final scaler = AppWindowScale.textScaler(
      width: 1680,
      userFactor: 1.4,
      platform: const _SizeDependentScaler(),
    );

    expect(scaler.scale(16), 32);
    expect(scaler.scale(24), closeTo(36.96, 0.001));
    expect(scaler.scale(0), 0);
  });
}
