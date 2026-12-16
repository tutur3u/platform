import 'package:flutter/material.dart' as material;
import 'package:flutter/widgets.dart';
import 'package:mobile/core/theme/app_theme.dart';
import 'package:mobile/core/theme/appearance/appearance_contrast.dart';
import 'package:mobile/core/theme/appearance/appearance_palettes.dart';
import 'package:mobile/core/theme/appearance/appearance_settings.dart';
import 'package:mobile/core/theme/colors.dart';
import 'package:mobile/core/theme/mobile_shad_theme.dart';
import 'package:mobile/core/theme/sorbet/sorbet_palettes.dart';
import 'package:mobile/core/theme/sorbet/sorbet_preferences.dart';
import 'package:mobile/core/theme/sorbet/sorbet_theme.dart';
import 'package:mobile/core/theme/sorbet/sorbet_tokens.dart';
import 'package:mobile/core/ui/tokens/app_color_tokens.dart';
import 'package:mobile/core/ui/tokens/app_typography.dart';
import 'package:mobile/core/widgets/shadcn_localizations_fallback.dart';
import 'package:mobile/core/widgets/shadcn_material_bridge.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

/// Derives app-wide shad and Material themes from [AppearanceSettings].
///
/// The base Classic dark palette uses the original [MobileShadTheme] and
/// [AppTheme] colours. Other palettes derive roles with WCAG AA contrast
/// against the theme's worst-case background blend.
abstract final class AppearanceTheme {
  static final _shadCache =
      <(AppearanceSettings, AppTextFont, Brightness), shad.ThemeData>{};
  static final _materialCache =
      <(AppearanceSettings, Brightness), material.ThemeData>{};
  static final _sorbetCache =
      <(SorbetTheme, AppTextFont, Brightness), shad.ThemeData>{};
  static final _materialFontCache =
      <
        (AppearanceSettings?, SorbetTheme?, AppTextFont, Brightness),
        material.ThemeData
      >{};

  static String? interfaceFontFamily(SorbetTheme? sorbet) => sorbet == null
      ? const AppTypography().fontFamily
      : SorbetAppTheme.fontFamily(sorbet.font);

  static bool _usesBaseScheme(AppearanceSettings settings, Brightness b) =>
      b == Brightness.dark &&
      settings.theme == AppearanceThemeId.classic &&
      !settings.hasAmbientBackground &&
      AppearancePalettes.effectiveAccentId(settings) ==
          AppearanceAccentId.neutral;

  /// An app root at the default appearance with the Material bridge, for
  /// surfaces that run before account settings load, such as device mode.
  static Widget defaultApp({required Widget home}) => shad.ShadcnApp(
    debugShowCheckedModeBanner: false,
    theme: shadTheme(const AppearanceSettings(), Brightness.light),
    darkTheme: shadTheme(const AppearanceSettings(), Brightness.dark),
    localizationsDelegates: const [
      ...AppLocalizations.localizationsDelegates,
      AppShadcnLocalizationsDelegate(),
    ],
    supportedLocales: AppLocalizations.supportedLocales,
    builder: ShadcnMaterialBridge.appBuilder,
    home: home,
  );

  static shad.ThemeData shadTheme(AppearanceSettings settings, Brightness b) {
    final base = b == Brightness.dark
        ? MobileShadTheme.dark
        : MobileShadTheme.light;
    final useBase = _usesBaseScheme(settings, b);
    final font = settings.textFont;
    if (useBase && font == AppTextFont.interfaceDefault) return base;
    return _remember(_shadCache, (_colorKey(settings), font, b), () {
      final theme = useBase
          ? base
          : base.copyWith(colorScheme: () => colorScheme(settings, b));
      return font == AppTextFont.interfaceDefault
          ? theme
          : theme.copyWith(
              typography: () => theme.typography.copyWith(
                sans: () => TextStyle(fontFamily: font.resolveFamily(null)),
              ),
            );
    });
  }

  /// The app's shad theme: [shadTheme] itself without [sorbet], otherwise
  /// the Sorbet roles, radius, sans family and mono family on the mobile
  /// shad base.
  static shad.ThemeData shadThemeFor(
    AppearanceSettings settings,
    SorbetTheme? sorbet,
    Brightness b,
  ) {
    if (sorbet == null) return shadTheme(settings, b);
    return _remember(_sorbetCache, (sorbet, settings.textFont, b), () {
      final base = b == Brightness.dark
          ? MobileShadTheme.dark
          : MobileShadTheme.light;
      final roles = SorbetAppTheme.colorTokens(sorbet, b);
      final hues = SorbetPalettes.hues(sorbet.preset, b);
      final family = settings.textFont.resolveFamily(
        interfaceFontFamily(sorbet),
      );
      return base.copyWith(
        colorScheme: () => base.colorScheme.copyWith(
          background: () => roles.background,
          foreground: () => roles.foreground,
          card: () => roles.card,
          cardForeground: () => roles.cardForeground,
          popover: () => roles.popover,
          popoverForeground: () => roles.popoverForeground,
          primary: () => roles.primary,
          primaryForeground: () => roles.primaryForeground,
          secondary: () => roles.secondary,
          secondaryForeground: () => roles.secondaryForeground,
          muted: () => roles.muted,
          mutedForeground: () => roles.mutedForeground,
          accent: () => roles.accent,
          accentForeground: () => roles.accentForeground,
          destructive: () => roles.destructive,
          border: () => roles.border,
          input: () => roles.input,
          ring: () => roles.ring,
          chart1: () => hues.blue.ink,
          chart2: () => hues.green.ink,
          chart3: () => hues.orange.ink,
          chart4: () => hues.purple.ink,
          chart5: () => hues.pink.ink,
        ),
        radius: () => SorbetAppTheme.radiusScale(sorbet.radius),
        typography: () => base.typography.copyWith(
          sans: () => TextStyle(fontFamily: family),
          mono: () => const TextStyle(fontFamily: SorbetFonts.mono),
        ),
      );
    });
  }

  static material.ThemeData materialTheme(
    AppearanceSettings settings,
    Brightness b,
  ) => materialThemeFor(settings, null, b);

  static material.ThemeData materialThemeFor(
    AppearanceSettings settings,
    SorbetTheme? sorbet,
    Brightness b,
  ) {
    final font = settings.textFont;
    final base = sorbet == null
        ? _classicMaterialTheme(settings, b)
        : SorbetAppTheme.materialTheme(
            font == AppTextFont.system
                ? sorbet.copyWith(font: SorbetFont.system)
                : sorbet,
            b,
          );
    if (font == AppTextFont.interfaceDefault) return base;
    final key = (sorbet == null ? _colorKey(settings) : null, sorbet, font, b);
    return _remember(_materialFontCache, key, () {
      final family = font.resolveFamily(null);
      final defaults =
          base.extension<SorbetTokens>()?.typography ?? const AppTypography();
      return base.copyWith(
        textTheme: family == null
            ? null
            : base.textTheme.apply(fontFamily: family),
        primaryTextTheme: family == null
            ? null
            : base.primaryTextTheme.apply(fontFamily: family),
        extensions: [
          ...base.extensions.values,
          AppTypographyTheme(
            AppTypography(
              fontFamily: family,
              monoFamily: defaults.monoFamily,
              scale: defaults.scale,
            ),
          ),
        ],
      );
    });
  }

  static material.ThemeData _classicMaterialTheme(
    AppearanceSettings settings,
    Brightness b,
  ) {
    final base = b == Brightness.dark ? AppTheme.dark : AppTheme.light;
    if (_usesBaseScheme(settings, b)) return base;
    final key = (_colorKey(settings), b);
    return _remember(_materialCache, key, () {
      final scheme = colorScheme(settings, b);
      final page = settings.hasAmbientBackground
          ? const Color(0x00000000)
          : scheme.background;
      final neutral =
          AppearancePalettes.effectiveAccentId(settings) ==
          AppearanceAccentId.neutral;
      Color tint(double t) => Color.lerp(scheme.background, scheme.primary, t)!;
      // Chips, FABs, indicators and tinted surfaces follow the accent.
      final accentRoles = neutral
          ? base.colorScheme
          : base.colorScheme.copyWith(
              primary: scheme.primary,
              onPrimary: scheme.primaryForeground,
              primaryContainer: tint(0.18),
              onPrimaryContainer: scheme.foreground,
              secondary: scheme.primary,
              onSecondary: scheme.primaryForeground,
              secondaryContainer: tint(0.12),
              onSecondaryContainer: scheme.foreground,
              tertiary: scheme.primary,
              onTertiary: scheme.primaryForeground,
              tertiaryContainer: tint(0.12),
              onTertiaryContainer: scheme.foreground,
              surfaceTint: scheme.primary,
            );
      return base.copyWith(
        scaffoldBackgroundColor: page,
        colorScheme: accentRoles.copyWith(
          surface: scheme.background,
          onSurface: scheme.foreground,
          onSurfaceVariant: scheme.mutedForeground,
          error: scheme.destructive,
          onError: labelOn(scheme.destructive),
          surfaceContainerLowest: scheme.card,
          surfaceContainerLow: scheme.card,
          surfaceContainer: scheme.muted,
          surfaceContainerHigh: scheme.muted,
          surfaceContainerHighest: scheme.border,
          outline: scheme.border,
          outlineVariant: scheme.border,
        ),
        dividerTheme: material.DividerThemeData(color: scheme.border),
        extensions: [colorTokens(scheme, b)],
      );
    });
  }

  /// The resolved shad colour scheme for an appearance.
  static shad.ColorScheme colorScheme(
    AppearanceSettings settings,
    Brightness b,
  ) {
    final base =
        (b == Brightness.dark ? MobileShadTheme.dark : MobileShadTheme.light)
            .colorScheme;
    if (_usesBaseScheme(settings, b)) return base;
    final dark = b == Brightness.dark;
    final tones = AppearancePalettes.of(settings.theme).tones(b);
    const white = Color(0xFFFFFFFF);
    Color mix(Color a, Color c, double t) => Color.lerp(a, c, t)!;
    // Light cards are white over a tinted page; dark cards lift the page.
    final card = dark ? mix(tones.base, white, 0.08) : white;
    final subtle = mix(tones.base, tones.foreground, dark ? 0.1 : 0.05);
    final line = mix(tones.base, tones.foreground, dark ? 0.16 : 0.12);
    // Text may sit on any blend of these; the channel bound covers them all.
    final worst = AppearanceContrast.channelBound([
      tones.base,
      ...tones.gradient,
      ...tones.blobs,
      card,
      subtle,
    ], lightest: dark);
    Color readable(Color color) => AppearanceContrast.ensureContrast(
      color,
      against: worst,
      target: AppearanceContrast.aaText,
    );
    final accent = readable(AppearancePalettes.accentColor(settings, b));
    final destructive = readable(base.destructive);
    return base.copyWith(
      background: () => tones.base,
      foreground: () => tones.foreground,
      card: () => card,
      cardForeground: () => tones.foreground,
      popover: () => card,
      popoverForeground: () => tones.foreground,
      primary: () => accent,
      primaryForeground: () => labelOn(accent),
      secondary: () => subtle,
      secondaryForeground: () => tones.foreground,
      muted: () => subtle,
      mutedForeground: () => tones.muted,
      accent: () => subtle,
      accentForeground: () => tones.foreground,
      destructive: () => destructive,
      border: () => line,
      input: () => line,
      ring: () => accent,
    );
  }

  /// Design-system roles for a resolved scheme. Status hues keep the Classic
  /// values and are lifted to AA against the scheme background.
  static AppColorTokens colorTokens(shad.ColorScheme scheme, Brightness b) {
    final status = AppColorTokens.fallback(b);
    Color readable(Color color) => AppearanceContrast.ensureContrast(
      color,
      against: scheme.background,
      target: AppearanceContrast.aaText,
    );
    return AppColorTokens(
      brightness: b,
      background: scheme.background,
      foreground: scheme.foreground,
      card: scheme.card,
      cardForeground: scheme.cardForeground,
      popover: scheme.popover,
      popoverForeground: scheme.popoverForeground,
      primary: scheme.primary,
      primaryForeground: scheme.primaryForeground,
      secondary: scheme.secondary,
      secondaryForeground: scheme.secondaryForeground,
      muted: scheme.muted,
      mutedForeground: scheme.mutedForeground,
      accent: scheme.accent,
      accentForeground: scheme.accentForeground,
      destructive: scheme.destructive,
      destructiveForeground: labelOn(scheme.destructive),
      border: scheme.border,
      input: scheme.input,
      ring: scheme.ring,
      success: readable(status.success),
      warning: readable(status.warning),
      info: readable(status.info),
    );
  }

  /// Near-white or near-black label, whichever reads better on [fill].
  static Color labelOn(Color fill) => AppearanceContrast.readableOn(
    fill,
    light: AppColors.textPrimaryDark,
    dark: AppColors.textPrimaryLight,
  );

  /// Only the fields that determine the Classic palette.
  static AppearanceSettings _colorKey(AppearanceSettings s) =>
      AppearanceSettings(
        theme: s.theme,
        accent: s.accent,
        backgroundStyle: s.backgroundStyle,
      );

  static T _remember<K, T>(Map<K, T> cache, K key, T Function() build) {
    final hit = cache[key];
    if (hit != null) return hit;
    if (cache.length > 16) cache.clear();
    return cache[key] = build();
  }
}
