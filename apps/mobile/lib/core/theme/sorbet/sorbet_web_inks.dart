import 'package:flutter/material.dart';
import 'package:mobile/core/theme/sorbet/sorbet_preferences.dart';

/// Inks of the web hues outside the nine Sorbet hues, as `sorbet.css` and
/// `sorbet-presets.css` set `--cyan` and `--indigo`. The web tints icons with
/// them (`text-dynamic-cyan`, `text-dynamic-indigo`), so surfaces that mirror
/// those icons read them here. Classic themes do not carry it.
@immutable
class SorbetWebInks extends ThemeExtension<SorbetWebInks> {
  const SorbetWebInks({required this.cyan, required this.indigo});

  factory SorbetWebInks.resolve(SorbetPreset preset, Brightness brightness) =>
      switch ((preset == SorbetPreset.highContrast, brightness)) {
        (false, Brightness.light) => light,
        (false, Brightness.dark) => dark,
        (true, Brightness.light) => highContrastLight,
        (true, Brightness.dark) => highContrastDark,
      };

  static const light = SorbetWebInks(
    cyan: Color(0xFF0F6470),
    indigo: Color(0xFF4338A8),
  );
  static const dark = SorbetWebInks(
    cyan: Color(0xFF8EDCEA),
    indigo: Color(0xFFC3C0FF),
  );
  static const highContrastLight = SorbetWebInks(
    cyan: Color(0xFF08454D),
    indigo: Color(0xFF2B2275),
  );
  static const highContrastDark = SorbetWebInks(
    cyan: Color(0xFFBDEFF7),
    indigo: Color(0xFFDCDAFF),
  );

  final Color cyan;
  final Color indigo;

  static SorbetWebInks? maybeOf(BuildContext context) =>
      Theme.of(context).extension<SorbetWebInks>();

  @override
  SorbetWebInks copyWith({Color? cyan, Color? indigo}) =>
      SorbetWebInks(cyan: cyan ?? this.cyan, indigo: indigo ?? this.indigo);

  @override
  SorbetWebInks lerp(SorbetWebInks? other, double t) => other == null
      ? this
      : SorbetWebInks(
          cyan: Color.lerp(cyan, other.cyan, t)!,
          indigo: Color.lerp(indigo, other.indigo, t)!,
        );
}
