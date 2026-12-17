import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/app/view/app_appearance.dart';
import 'package:mobile/core/theme/appearance/appearance_scope.dart';
import 'package:mobile/core/theme/appearance/appearance_settings.dart';
import 'package:mobile/core/theme/appearance/appearance_theme.dart';
import 'package:mobile/core/theme/sorbet/sorbet_preferences.dart';
import 'package:mobile/core/theme/sorbet/sorbet_scope.dart';
import 'package:mobile/core/widgets/shadcn_localizations_fallback.dart';
import 'package:mobile/core/widgets/shadcn_material_bridge.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

typedef ShadcnAppBar = shad.AppBar;

extension PumpApp on WidgetTester {
  void showLegacyToast(BuildContext context, Widget content) {
    shad.showToast(context: context, builder: (_, _) => content);
  }

  Future<void> setAppLifecycle(AppLifecycleState state) async {
    await binding.defaultBinaryMessenger.handlePlatformMessage(
      SystemChannels.lifecycle.name,
      SystemChannels.lifecycle.codec.encodeMessage(state.toString()),
      null,
    );
  }

  Future<void> pumpApp(Widget widget, {ThemeMode? themeMode}) {
    final router = GoRouter(
      initialLocation: '/test',
      routes: [
        GoRoute(
          path: '/',
          builder: (context, state) => const SizedBox.shrink(),
        ),
        GoRoute(
          path: '/test',
          builder: (context, state) => shad.DrawerOverlay(child: widget),
        ),
      ],
    );
    addTearDown(router.dispose);

    return pumpWidget(
      shad.ShadcnApp.router(
        debugShowCheckedModeBanner: false,
        themeMode: switch (themeMode) {
          ThemeMode.light => shad.ThemeMode.light,
          ThemeMode.dark => shad.ThemeMode.dark,
          ThemeMode.system || null => shad.ThemeMode.system,
        },
        theme: const shad.ThemeData(colorScheme: shad.ColorSchemes.lightZinc),
        darkTheme: const shad.ThemeData.dark(
          colorScheme: shad.ColorSchemes.darkZinc,
        ),
        localizationsDelegates: const [
          ...AppLocalizations.localizationsDelegates,
          AppShadcnLocalizationsDelegate(),
        ],
        supportedLocales: AppLocalizations.supportedLocales,
        routerConfig: router,
        builder: ShadcnMaterialBridge.appBuilder,
      ),
    );
  }

  /// Pumps the app shell around [router]; [wrap] adds providers above it.
  /// With [brightness], the app uses the default appearance theme for it.
  Future<void> pumpAppRouter(
    GoRouter router, {
    Widget Function(Widget app)? wrap,
    Brightness? brightness,
    Locale? locale,
  }) {
    final app = shad.ShadcnApp.router(
      debugShowCheckedModeBanner: false,
      theme: brightness == null
          ? const shad.ThemeData(colorScheme: shad.ColorSchemes.lightZinc)
          : AppearanceTheme.shadTheme(const AppearanceSettings(), brightness),
      localizationsDelegates: const [
        ...AppLocalizations.localizationsDelegates,
        AppShadcnLocalizationsDelegate(),
      ],
      locale: locale,
      supportedLocales: AppLocalizations.supportedLocales,
      routerConfig: router,
      builder: ShadcnMaterialBridge.appBuilder,
    );
    return pumpWidget(wrap == null ? app : wrap(app));
  }

  /// Pumps [home] in the default appearance theme for [brightness];
  /// [wrap] adds providers above the app.
  Future<void> pumpThemedHome(
    Widget home, {
    Brightness brightness = Brightness.light,
    Widget Function(Widget app)? wrap,
  }) {
    final app = shad.ShadcnApp(
      debugShowCheckedModeBanner: false,
      theme: AppearanceTheme.shadTheme(const AppearanceSettings(), brightness),
      localizationsDelegates: const [
        ...AppLocalizations.localizationsDelegates,
        AppShadcnLocalizationsDelegate(),
      ],
      supportedLocales: AppLocalizations.supportedLocales,
      builder: ShadcnMaterialBridge.appBuilder,
      home: home,
    );
    return pumpWidget(wrap == null ? app : wrap(app));
  }

  Future<void> drainShadToastTimers() async {
    await pump(const Duration(seconds: 6));
    await pump(const Duration(milliseconds: 50));
  }
}

/// Real appearance/router boundary shared by shell regression fixtures.
Widget shellTestApp({
  required GoRouter router,
  Widget Function(Widget)? navigatorBoundary,
  Brightness brightness = Brightness.light,
}) => shad.ShadcnApp.router(
  debugShowCheckedModeBanner: false,
  theme: AppearanceTheme.shadTheme(const AppearanceSettings(), brightness),
  localizationsDelegates: const [
    ...AppLocalizations.localizationsDelegates,
    AppShadcnLocalizationsDelegate(),
  ],
  supportedLocales: AppLocalizations.supportedLocales,
  routerConfig: router,
  builder: (context, child) => AppearanceBackdrop(
    settings: const AppearanceSettings(),
    child: ShadcnMaterialBridge(
      navigatorBoundary: navigatorBoundary,
      child: child!,
    ),
  ),
);

/// [home] inside a page scaffold with the real appearance themes and ambient
/// backdrop, so gradient and blob styles render as they do in the app.
Widget appearanceTestApp({
  required Widget home,
  AppearanceSettings appearance = const AppearanceSettings(),
  Brightness brightness = Brightness.light,
}) => shad.ShadcnApp(
  debugShowCheckedModeBanner: false,
  theme: AppearanceTheme.shadTheme(appearance, Brightness.light),
  darkTheme: AppearanceTheme.shadTheme(appearance, Brightness.dark),
  themeMode: brightness == Brightness.dark
      ? shad.ThemeMode.dark
      : shad.ThemeMode.light,
  enableThemeAnimation: false,
  localizationsDelegates: const [
    ...AppLocalizations.localizationsDelegates,
    AppShadcnLocalizationsDelegate(),
  ],
  supportedLocales: AppLocalizations.supportedLocales,
  builder: (context, child) => AppearanceBackdrop(
    settings: appearance,
    child: ShadcnMaterialBridge.appBuilder(context, child),
  ),
  home: shad.Scaffold(child: home),
);

/// [home] through the app's theme pipeline: the classic or [sorbet] shad
/// theme, the appearance host and the Material bridge, with animations off.
/// [boundaryKey] marks a repaint boundary around the app for goldens; [locale]
/// localizes overlays (sheets, dialogs) too, not only [home].
Widget sorbetTestApp({
  required Widget home,
  AppearanceSettings appearance = const AppearanceSettings(),
  SorbetTheme? sorbet,
  Brightness brightness = Brightness.light,
  Key? boundaryKey,
  Locale? locale,
}) => shad.ShadcnApp(
  debugShowCheckedModeBanner: false,
  locale: locale,
  theme: AppearanceTheme.shadThemeFor(appearance, sorbet, Brightness.light),
  darkTheme: AppearanceTheme.shadThemeFor(appearance, sorbet, Brightness.dark),
  themeMode: brightness == Brightness.dark
      ? shad.ThemeMode.dark
      : shad.ThemeMode.light,
  enableThemeAnimation: false,
  localizationsDelegates: const [
    ...AppLocalizations.localizationsDelegates,
    AppShadcnLocalizationsDelegate(),
  ],
  supportedLocales: AppLocalizations.supportedLocales,
  builder: (context, child) => RepaintBoundary(
    key: boundaryKey,
    child: MediaQuery(
      data: MediaQuery.of(context).copyWith(disableAnimations: true),
      child: SorbetAppearanceHost(
        appearance: appearance,
        sorbet: sorbet,
        child: ShadcnMaterialBridge.appBuilder(context, child),
      ),
    ),
  ),
  home: home,
);

/// A routed page under the app's light theme pipeline in a fixed [locale]:
/// the [sorbet] or classic shad theme, the appearance host and the Material
/// bridge. Routes wrap their page in [routedTestPage] for drawer and sheet
/// hosting. Store screenshots render through this root.
Widget routedSorbetTestApp({
  required GoRouter router,
  required Locale locale,
  AppearanceSettings appearance = const AppearanceSettings(),
  SorbetTheme? sorbet,
  Brightness brightness = Brightness.light,
  Key? boundaryKey,
}) => shad.ShadcnApp.router(
  debugShowCheckedModeBanner: false,
  theme: AppearanceTheme.shadThemeFor(appearance, sorbet, Brightness.light),
  darkTheme: AppearanceTheme.shadThemeFor(appearance, sorbet, Brightness.dark),
  themeMode: brightness == Brightness.dark
      ? shad.ThemeMode.dark
      : shad.ThemeMode.light,
  locale: locale,
  localizationsDelegates: const [
    ...AppLocalizations.localizationsDelegates,
    AppShadcnLocalizationsDelegate(),
  ],
  supportedLocales: AppLocalizations.supportedLocales,
  routerConfig: router,
  builder: (context, child) {
    final hosted = SorbetAppearanceHost(
      appearance: appearance,
      sorbet: sorbet,
      child: ShadcnMaterialBridge(child: child ?? const SizedBox.shrink()),
    );
    if (boundaryKey == null) return hosted;
    return RepaintBoundary(
      key: boundaryKey,
      child: MediaQuery(
        data: MediaQuery.of(context).copyWith(disableAnimations: true),
        child: hosted,
      ),
    );
  },
);

/// Hosts the drawers and sheets a routed [page] opens.
Widget routedTestPage(Widget page) => shad.DrawerOverlay(child: page);

/// [home] through the app builder's order: the platform [textScaler], the
/// appearance host (window and user text size) and the Material bridge.
Widget appBuilderTestApp({
  required Widget home,
  required AppearanceSettings appearance,
  required TextScaler textScaler,
  SorbetTheme? sorbet,
}) => shad.ShadcnApp(
  theme: AppearanceTheme.shadThemeFor(appearance, sorbet, Brightness.light),
  themeMode: shad.ThemeMode.light,
  enableThemeAnimation: false,
  home: home,
  builder: (context, child) => MediaQuery(
    data: MediaQuery.of(context).copyWith(textScaler: textScaler),
    child: AppAppearanceHost(
      appearance: appearance,
      sorbet: sorbet,
      child: ShadcnMaterialBridge(child: child!),
    ),
  ),
);

/// The font family the shad theme applies to all text below [context].
String? shadSansFamilyOf(BuildContext context) =>
    shad.Theme.of(context).typography.sans.fontFamily;
