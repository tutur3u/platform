import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/theme/app_theme.dart';
import 'package:mobile/core/theme/appearance/appearance_settings.dart';
import 'package:mobile/core/theme/appearance/appearance_theme.dart';
import 'package:mobile/core/theme/sorbet/sorbet_preferences.dart';
import 'package:mobile/core/theme/sorbet/sorbet_theme.dart';
import 'package:mobile/core/theme/sorbet/sorbet_tokens.dart';
import 'package:mobile/core/ui/ui.dart';

import '../../helpers/pump_app.dart';

void main() {
  group('classic typography', () {
    const type = AppTypography();

    test('component roles equal the legacy styles they replace', () {
      expect(type.ui, type.textSmall);
      expect(type.uiSm, type.xSmall.merge(type.medium));
      expect(type.uiCompact, type.small);
      expect(type.body, type.base);
      expect(type.bodySm, type.small);
      expect(type.caption, type.label);
    });

    test('keeps Noto Sans and no line heights', () {
      for (final style in [type.title, type.heading, type.ui, type.numeric]) {
        expect(style.fontFamily, 'NotoSans');
        expect(style.height, isNull);
      }
      expect(type.numeric.fontFeatures, [const FontFeature.tabularFigures()]);
    });

    testWidgets('AppTokens hands out the classic scale', (tester) async {
      late AppTokens tokens;
      await tester.pumpWidget(
        sorbetTestApp(
          home: Builder(
            builder: (context) {
              tokens = AppTokens.of(context);
              return const SizedBox();
            },
          ),
        ),
      );
      expect(tokens.typography, const AppTypography());
    });

    test('the classic themes keep their text themes', () {
      for (final b in Brightness.values) {
        final base = b == Brightness.dark ? AppTheme.dark : AppTheme.light;
        final shad = AppearanceTheme.shadThemeFor(
          const AppearanceSettings(),
          null,
          b,
        ).typography;
        expect(shad.sans.fontFamily, 'NotoSans');
        expect(shad.mono.fontFamily, isNot(SorbetFonts.mono));
        expect(
          AppearanceTheme.materialTheme(
            const AppearanceSettings(),
            b,
          ).textTheme,
          base.textTheme,
        );
      }
    });
  });

  group('Sorbet typography', () {
    final type = SorbetTokens.resolve(
      const SorbetTheme(),
      Brightness.light,
      ring: const Color(0xFF000000),
    ).typography;

    test('paints the web metrics on phones', () {
      void expectStyle(
        TextStyle style,
        double size,
        FontWeight weight, {
        double? lineHeight,
      }) {
        expect(style.fontSize, size);
        expect(style.fontWeight, weight);
        if (lineHeight != null) {
          expect(style.height! * size, closeTo(lineHeight, 0.001));
        }
      }

      expectStyle(type.title, 20, FontWeight.w600, lineHeight: 28);
      expectStyle(type.heading, 16, FontWeight.w600, lineHeight: 24);
      expectStyle(type.body, 16, FontWeight.w400, lineHeight: 24);
      expectStyle(type.ui, 14, FontWeight.w500, lineHeight: 20);
      expectStyle(type.bodySm, 13, FontWeight.w400, lineHeight: 20);
      expectStyle(type.caption, 12, FontWeight.w500, lineHeight: 16);
      expectStyle(type.overline, 11, FontWeight.w400, lineHeight: 16);
      expectStyle(type.numeric, 12, FontWeight.w400, lineHeight: 16);
      expect(type.title.letterSpacing, closeTo(-0.2, 0.0001));
      expect(type.overline.letterSpacing, closeTo(1.32, 0.0001));
    });

    test('label and numeric are mono; the rest is sans', () {
      expect(type.overline.fontFamily, 'JetBrainsMono');
      expect(type.numeric.fontFamily, 'JetBrainsMono');
      expect(type.numeric.fontFeatures, [const FontFeature.tabularFigures()]);
      expect(type.title.fontFamily, 'Nunito');
      expect(type.base.fontFamily, 'Nunito');
      expect(type.base.fontSize, 14);
    });

    for (final (font, family) in [
      (SorbetFont.nunito, 'Nunito'),
      (SorbetFont.noto, 'NotoSans'),
      (SorbetFont.system, null),
    ]) {
      test('the ${font.name} setting drives every sans family', () {
        final sorbet = SorbetTheme(font: font);
        for (final b in Brightness.values) {
          final material = SorbetAppTheme.materialTheme(sorbet, b);
          final tokens = material.extension<SorbetTokens>()!;
          expect(tokens.typography.fontFamily, family);
          expect(tokens.typography.monoFamily, 'JetBrainsMono');
          final shad = AppearanceTheme.shadThemeFor(
            const AppearanceSettings(),
            sorbet,
            b,
          ).typography;
          expect(shad.sans.fontFamily, family);
          expect(shad.mono.fontFamily, 'JetBrainsMono');
          if (family != null) {
            expect(material.textTheme.bodyMedium?.fontFamily, family);
            expect(material.textTheme.displayLarge?.fontFamily, family);
          }
        }
      });
    }

    test('the Material text theme maps the contract roles', () {
      final text = SorbetAppTheme.materialTheme(
        const SorbetTheme(),
        Brightness.light,
      ).textTheme;
      for (final (style, role) in [
        (text.titleLarge, type.title),
        (text.titleMedium, type.heading),
        (text.bodyLarge, type.bodyLg),
        (text.bodyMedium, type.body),
        (text.bodySmall, type.bodySm),
        (text.labelLarge, type.ui),
        (text.labelMedium, type.uiSm),
        (text.labelSmall, type.caption),
      ]) {
        expect(style?.fontSize, role.fontSize);
        expect(style?.fontWeight, role.fontWeight);
        expect(style?.height, role.height);
        expect(style?.fontFamily, 'Nunito');
        expect(style?.color, isNotNull);
      }
    });

    testWidgets('AppTokens hands out the Sorbet scale', (tester) async {
      tester.view
        ..devicePixelRatio = 1
        ..physicalSize = const Size(390, 844);
      addTearDown(tester.view.reset);
      late AppTokens tokens;
      await tester.pumpWidget(
        sorbetTestApp(
          sorbet: const SorbetTheme(font: SorbetFont.noto),
          home: Builder(
            builder: (context) {
              tokens = AppTokens.of(context);
              return const SizedBox();
            },
          ),
        ),
      );
      expect(tokens.typography.fontFamily, 'NotoSans');
      expect(tokens.typography.scale, same(AppTypeScale.sorbet));
      // Phones paint the web's component metrics with a 16px body.
      expect(tokens.typography.body.fontSize, 16);
      expect(tokens.typography.ui.fontSize, 14);
      expect(tokens.typography.ui.fontWeight, FontWeight.w500);
      expect(tokens.typography.title.fontWeight, FontWeight.w600);

      // 599dp is still a phone; 600dp is the medium breakpoint, where Sorbet
      // takes the web metrics, and the scale returns below it.
      for (final (width, scale) in [
        (599.0, AppTypeScale.sorbet),
        (600.0, AppTypeScale.sorbetWeb),
        (1280.0, AppTypeScale.sorbetWeb),
        (599.0, AppTypeScale.sorbet),
      ]) {
        tester.view.physicalSize = Size(width, 800);
        await tester.pumpAndSettle();
        expect(tokens.typography.scale, same(scale), reason: '$width');
        expect(tokens.typography.fontFamily, 'NotoSans', reason: '$width');
      }
      tester.view.physicalSize = const Size(1280, 800);
      await tester.pumpAndSettle();
      expect(tokens.typography.body.fontSize, 14);
      expect(tokens.typography.ui.fontWeight, FontWeight.w500);
    });

    test('legacy size getters take the web step under both Sorbet scales', () {
      const classic = AppTypography();
      for (final scale in [AppTypeScale.sorbet, AppTypeScale.sorbetWeb]) {
        final type = classic.withScale(scale);
        for (final (style, size) in [
          (type.xSmall, 12.0),
          (type.label, 12.0),
          (type.small, 13.0),
          (type.base, 14.0),
          (type.p, 14.0),
          (type.large, 16.0),
          (type.h4, 16.0),
          (type.xLarge, 18.0),
          (type.x2Large, 20.0),
          (type.h3, 20.0),
          (type.x3Large, 24.0),
          (type.h1, 30.0),
        ]) {
          expect(style.fontSize, size);
        }
      }
      expect(classic.base.fontSize, 16);
      expect(classic.h4.fontSize, 18);
    });
  });
}
