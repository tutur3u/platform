import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/theme/dynamic_colors.dart';
import 'package:mobile/core/theme/sorbet/sorbet_preferences.dart';
import 'package:mobile/core/theme/sorbet/sorbet_tokens.dart';
import 'package:mobile/core/theme/sorbet/sorbet_web_inks.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/shell/view/shell_account_menu_style.dart';

import '../../../helpers/pump_app.dart';

/// The account menu tints its icons as tuturuuu.com does
/// (`text-dynamic-<hue>`): Sorbet inks under Sorbet, including the web-only
/// cyan and indigo inks of `sorbet.css`, and the classic dynamic colours
/// otherwise.
void main() {
  Future<BuildContext> pump(
    WidgetTester tester, {
    SorbetTheme? sorbet,
    Brightness brightness = Brightness.light,
  }) async {
    late BuildContext context;
    await tester.pumpWidget(
      sorbetTestApp(
        sorbet: sorbet,
        brightness: brightness,
        home: Builder(
          builder: (c) {
            context = c;
            return const SizedBox();
          },
        ),
      ),
    );
    return context;
  }

  for (final brightness in Brightness.values) {
    testWidgets('Sorbet ${brightness.name} uses the web Sorbet inks', (
      tester,
    ) async {
      final context = await pump(
        tester,
        sorbet: const SorbetTheme(),
        brightness: brightness,
      );
      final hues = SorbetTokens.maybeOf(context)!.hues;
      final web = brightness == Brightness.dark
          ? SorbetWebInks.dark
          : SorbetWebInks.light;
      for (final (tint, color) in [
        (AccountMenuTint.blue, hues.blue.ink),
        (AccountMenuTint.purple, hues.purple.ink),
        (AccountMenuTint.yellow, hues.yellow.ink),
        (AccountMenuTint.pink, hues.pink.ink),
        (AccountMenuTint.orange, hues.orange.ink),
        (AccountMenuTint.red, hues.red.ink),
        (AccountMenuTint.indigo, web.indigo),
        (AccountMenuTint.cyan, web.cyan),
      ]) {
        expect(accountMenuTint(context, tint), color, reason: tint.name);
      }
    });
  }

  testWidgets('light Sorbet inks match sorbet.css', (tester) async {
    final context = await pump(tester, sorbet: const SorbetTheme());
    expect(
      accountMenuTint(context, AccountMenuTint.blue),
      const Color(0xFF2A55A8),
    );
    expect(
      accountMenuTint(context, AccountMenuTint.indigo),
      const Color(0xFF4338A8),
    );
    expect(
      accountMenuTint(context, AccountMenuTint.cyan),
      const Color(0xFF0F6470),
    );
  });

  testWidgets('high contrast takes its preset inks', (tester) async {
    final context = await pump(
      tester,
      sorbet: const SorbetTheme(preset: SorbetPreset.highContrast),
    );
    expect(
      accountMenuTint(context, AccountMenuTint.indigo),
      SorbetWebInks.highContrastLight.indigo,
    );
  });

  testWidgets('classic uses the dynamic colours', (tester) async {
    final context = await pump(tester);
    final classic = DynamicColors.of(context);
    expect(accountMenuTint(context, AccountMenuTint.blue), classic.blue);
    expect(accountMenuTint(context, AccountMenuTint.cyan), classic.cyan);
    expect(accountMenuTint(context, AccountMenuTint.red), classic.red);
  });

  testWidgets('a disabled row dims its tint as the web does', (tester) async {
    final context = await pump(tester, sorbet: const SorbetTheme());
    final ink = accountMenuTint(context, AccountMenuTint.purple);
    expect(
      accountMenuIconColor(context, AccountMenuTint.purple, enabled: true),
      ink,
    );
    expect(
      accountMenuIconColor(context, AccountMenuTint.purple, enabled: false),
      ink.withValues(alpha: 0.5),
    );
    expect(accountMenuIconColor(context, null, enabled: false), isNull);
  });

  testWidgets('a highlighted row takes the accent fill and text', (
    tester,
  ) async {
    final context = await pump(tester, sorbet: const SorbetTheme());
    final colors = AppTokens.of(context).colorScheme;
    final style = accountItemStyle(context);
    Color? fill(Set<WidgetState> s) => style.backgroundColor?.resolve(s);
    Color? text(Set<WidgetState> s) => style.foregroundColor?.resolve(s);
    expect(fill({}), isNull);
    expect(text({}), colors.popoverForeground);
    for (final state in [
      WidgetState.hovered,
      WidgetState.focused,
      WidgetState.pressed,
    ]) {
      expect(fill({state}), colors.accent);
      expect(text({state}), colors.accentForeground);
    }
    expect(fill({WidgetState.disabled, WidgetState.hovered}), isNull);
    expect(
      text({WidgetState.disabled, WidgetState.hovered}),
      colors.popoverForeground.withValues(alpha: 0.5),
    );
  });
}
