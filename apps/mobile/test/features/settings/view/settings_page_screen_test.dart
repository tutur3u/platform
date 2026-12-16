import 'package:bloc_test/bloc_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/data/repositories/settings_repository.dart';
import 'package:mobile/data/repositories/workspace_permissions_repository.dart';
import 'package:mobile/features/settings/cubit/calendar_settings_cubit.dart';
import 'package:mobile/features/settings/cubit/finance_preferences_cubit.dart';
import 'package:mobile/features/settings/cubit/locale_cubit.dart';
import 'package:mobile/features/settings/cubit/theme_cubit.dart';
import 'package:mobile/features/settings/cubit/timezone_settings_cubit.dart';
import 'package:mobile/features/settings/view/settings_page.dart';
import 'package:mobile/features/settings/view/settings_search.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mocktail/mocktail.dart';

import '../../../helpers/mobile_screen_test_harness.dart';
import '../../../helpers/pump_app.dart';

class _MockCalendarSettingsCubit extends MockCubit<CalendarSettingsState>
    implements CalendarSettingsCubit {}

class _MockTimezoneSettingsCubit extends MockCubit<TimezoneSettingsState>
    implements TimezoneSettingsCubit {}

class _MockPermissionsRepository extends Mock
    implements WorkspacePermissionsRepository {}

void main() {
  setUpAll(initScreenTestSupabase);

  Future<(ScreenShellHandle, LocaleCubit)> pumpSettings(
    WidgetTester tester, {
    WorkspaceState workspaceState = screenTestWorkspaceState,
    TimezoneSettingsState timezoneState = const TimezoneSettingsState(
      loading: false,
      resolved: true,
      device: 'UTC',
    ),
    bool failPermissions = false,
    Locale locale = const Locale('en'),
    Size surfaceSize = standardPhoneSize,
    double textScale = 1.0,
  }) async {
    final calendar = _MockCalendarSettingsCubit();
    final timezone = _MockTimezoneSettingsCubit();
    final permissions = _MockPermissionsRepository();
    final settingsRepo = SettingsRepository();
    final financePrefs = FinancePreferencesCubit(
      settingsRepository: settingsRepo,
    );
    final themeCubit = ThemeCubit(settingsRepository: settingsRepo);
    final localeCubit = LocaleCubit(settingsRepository: settingsRepo);

    whenListen(
      calendar,
      const Stream<CalendarSettingsState>.empty(),
      initialState: const CalendarSettingsState(),
    );
    when(
      () => calendar.loadWorkspacePreference(any()),
    ).thenAnswer((_) async {});
    when(calendar.loadUserPreference).thenAnswer((_) async {});

    whenListen(
      timezone,
      const Stream<TimezoneSettingsState>.empty(),
      initialState: timezoneState,
    );
    when(
      () => timezone.load(
        userId: any(named: 'userId'),
        workspaceId: any(named: 'workspaceId'),
      ),
    ).thenAnswer((_) async {});

    if (failPermissions) {
      when(
        () => permissions.getPermissions(
          wsId: any(named: 'wsId'),
          userId: any(named: 'userId'),
        ),
      ).thenThrow(Exception('Permissions endpoint unavailable'));
    } else {
      when(
        () => permissions.getPermissions(
          wsId: any(named: 'wsId'),
          userId: any(named: 'userId'),
        ),
      ).thenAnswer(
        (_) async => const WorkspacePermissions(
          permissions: {manageWorkspaceSettingsPermission},
          isCreator: true,
        ),
      );
    }

    addTearDown(() async {
      await calendar.close();
      await timezone.close();
      await financePrefs.close();
      await themeCubit.close();
      await localeCubit.close();
    });

    final handle = await pumpScreenInShell(
      tester,
      initialLocation: Routes.settings,
      locale: locale,
      surfaceSize: surfaceSize,
      textScale: textScale,
      workspaceState: workspaceState,
      wrapProviders: (child) => MultiBlocProvider(
        providers: [
          BlocProvider<CalendarSettingsCubit>.value(value: calendar),
          BlocProvider<TimezoneSettingsCubit>.value(value: timezone),
          BlocProvider<FinancePreferencesCubit>.value(value: financePrefs),
          BlocProvider<ThemeCubit>.value(value: themeCubit),
          BlocProvider<LocaleCubit>.value(value: localeCubit),
        ],
        child: child,
      ),
      routes: [
        GoRoute(
          path: Routes.settings,
          builder: (_, _) =>
              routedTestPage(SettingsPage(permissionsRepository: permissions)),
        ),
        GoRoute(
          path: Routes.settingsPreferences,
          builder: (_, _) => routedTestPage(
            SettingsPage(
              section: SettingsSectionDestination.preferences,
              permissionsRepository: permissions,
            ),
          ),
        ),
        GoRoute(
          path: Routes.settingsAppearance,
          builder: (_, _) => const Center(child: Text('appearance-route')),
        ),
        GoRoute(
          path: Routes.settingsWorkspace,
          builder: (_, _) => const Center(child: Text('workspace-route')),
        ),
        GoRoute(
          path: Routes.settingsSession,
          builder: (_, _) => const Center(child: Text('session-route')),
        ),
        GoRoute(
          path: Routes.settingsAbout,
          builder: (_, _) => const Center(child: Text('about-route')),
        ),
      ],
    );

    return (handle, localeCubit);
  }

  testWidgets('covers loading, empty workspace, error and loaded data states', (
    tester,
  ) async {
    // Loading state: workspace loading shows fallback subtitle in workspace.
    final (loadingHandle, _) = await pumpSettings(
      tester,
      workspaceState: const WorkspaceState(status: WorkspaceStatus.loading),
      timezoneState: const TimezoneSettingsState(),
    );
    expectSingleTopNavbarAndDockBack(tester);
    final loadingL10n = screenL10n(tester);
    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('settings-workspace-row')),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text(loadingL10n.settingsNoWorkspaceSelected), findsOneWidget);
    expectNoLayoutOrFrameworkErrors(tester);
    await loadingHandle.dispose(tester);

    // Error state: timezone failure + permissions error degrades gracefully.
    final (errorHandle, _) = await pumpSettings(
      tester,
      failPermissions: true,
      timezoneState: const TimezoneSettingsState(
        loading: false,
        failed: true,
        errorMessage: 'Timezone service unavailable',
      ),
    );
    final errorL10n = screenL10n(tester);
    expect(find.text(errorL10n.settingsUserGroupTitle), findsOneWidget);
    expect(
      find.text(errorL10n.settingsInfrastructureSectionTitle),
      findsNothing,
    );
    expectNoLayoutOrFrameworkErrors(tester);
    await errorHandle.dispose(tester);

    // Data state + empty search results state.
    final (dataHandle, _) = await pumpSettings(tester);
    final l10n = screenL10n(tester);
    expect(find.text('Minh Nguyen'), findsOneWidget);
    expect(find.text(l10n.settingsAppearanceThemeTitle), findsOneWidget);
    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('settings-workspace-row')),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('Studio Workspace'), findsOneWidget);

    final searchAction = dataHandle.chromeActions.state
        .resolveForLocation(Routes.settings)
        .where((action) => action.id == 'settings-root-search')
        .firstOrNull;
    if (searchAction?.onPressed != null) {
      searchAction!.onPressed!();
      await pumpScreenFrames(tester);
    }
    final searchField = find.byType(TextField);
    if (searchField.evaluate().isNotEmpty) {
      await tester.enterText(searchField.first, 'zzz-nonexistent-setting');
      await pumpScreenFrames(tester);
      expect(find.byType(SettingsSearchResults), findsOneWidget);
    }
    expectNoLayoutOrFrameworkErrors(tester);
  });

  testWidgets('handles primary actions (appearance, language, workspace)', (
    tester,
  ) async {
    final (handle, localeCubit) = await pumpSettings(tester);
    final l10n = screenL10n(tester);
    expectSingleTopNavbarAndDockBack(tester);

    // Primary action 1: tap Workspace row -> navigates to workspace settings.
    final workspaceRow = find.byKey(const ValueKey('settings-workspace-row'));
    await expectReachableAboveFloatingDock(tester, workspaceRow);
    await tester.tap(workspaceRow);
    await pumpScreenFrames(tester);
    expect(handle.currentPath, Routes.settingsWorkspace);
    expect(find.text('workspace-route'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('shell-dock-back')));
    await pumpScreenFrames(tester);
    expect(handle.currentPath, Routes.settings);

    // Primary action 2: tap Appearance row -> navigates to appearance settings.
    final listScroll = find.byType(Scrollable).first;
    tester.state<ScrollableState>(listScroll).position.jumpTo(0);
    await pumpScreenFrames(tester);
    await tester.tap(find.byKey(const ValueKey('settings-appearance-row')));
    await pumpScreenFrames(tester);
    expect(handle.currentPath, Routes.settingsAppearance);
    expect(find.text('appearance-route'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('shell-dock-back')));
    await pumpScreenFrames(tester);
    expect(handle.currentPath, Routes.settings);

    // Primary action 3: open General -> tap Language row -> pick Vietnamese.
    await tester.ensureVisible(
      find.byKey(const ValueKey('settings-section-general')),
    );
    await pumpScreenFrames(tester);
    await tester.tap(find.byKey(const ValueKey('settings-section-general')));
    await pumpScreenFrames(tester);
    expect(handle.currentPath, Routes.settingsPreferences);
    await tester.tap(find.byKey(const ValueKey('settings-language-row')));
    await pumpScreenFrames(tester);
    await tester.tap(find.text(l10n.settingsLanguageVietnamese).last);
    await pumpScreenFrames(tester);
    expect(localeCubit.state.locale, const Locale('vi'));

    // Dock back returns to Settings list, then exits Settings.
    await tester.tap(find.byKey(const ValueKey('shell-dock-back')));
    await pumpScreenFrames(tester);
    expect(handle.currentPath, Routes.settings);
    await tester.tap(find.byKey(const ValueKey('shell-dock-back')));
    await pumpScreenFrames(tester);
    expect(handle.currentPath, isNot(Routes.settings));
    expectNoLayoutOrFrameworkErrors(tester);
  });

  testWidgets('localizes section and row labels in en and vi', (tester) async {
    final labelsByLocale = <String, (String, String, String)>{};
    for (final locale in const [Locale('en'), Locale('vi')]) {
      final (handle, _) = await pumpSettings(tester, locale: locale);
      final l10n = screenL10n(tester);
      expect(find.text(l10n.settingsUserGroupTitle), findsOneWidget);
      expect(find.text(l10n.settingsAppearanceThemeTitle), findsOneWidget);
      expect(find.text(l10n.settingsNotificationsTitle), findsOneWidget);
      labelsByLocale[locale.languageCode] = (
        l10n.settingsUserGroupTitle,
        l10n.settingsAppearanceThemeTitle,
        l10n.settingsNotificationsTitle,
      );
      expectNoLayoutOrFrameworkErrors(tester);
      await handle.dispose(tester);
    }

    expect(labelsByLocale['en']!.$1, isNot(labelsByLocale['vi']!.$1));
    expect(labelsByLocale['en']!.$2, isNot(labelsByLocale['vi']!.$2));
    expect(labelsByLocale['en']!.$3, isNot(labelsByLocale['vi']!.$3));
  });

  for (final scale in const [1.0, 2.0]) {
    testWidgets(
      'renders without overflow at 320x568 with ${scale}x text scale',
      (tester) async {
        await pumpSettings(
          tester,
          surfaceSize: compactPhoneSize,
          textScale: scale,
        );
        expectSingleTopNavbarAndDockBack(tester);
        expect(find.text('Minh Nguyen'), findsOneWidget);
        expectNoLayoutOrFrameworkErrors(tester);
      },
    );
  }

  testWidgets('bottom settings row clears floating dock and navigates', (
    tester,
  ) async {
    final (handle, _) = await pumpSettings(
      tester,
      surfaceSize: compactPhoneSize,
    );
    final l10n = screenL10n(tester);
    final lastRow = find.text(l10n.settingsAboutSupportTitle);
    await expectReachableAboveFloatingDock(tester, lastRow);

    await tester.tap(lastRow);
    await pumpScreenFrames(tester);
    expect(handle.currentPath, Routes.settingsAbout);
    expect(find.text('about-route'), findsOneWidget);
    expectNoLayoutOrFrameworkErrors(tester);
  });
}
