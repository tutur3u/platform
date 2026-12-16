import 'dart:async';

import 'package:bloc_test/bloc_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/data/repositories/settings_repository.dart';
import 'package:mobile/data/repositories/workspace_permissions_repository.dart';
import 'package:mobile/features/apps/cubit/app_tab_cubit.dart';
import 'package:mobile/features/assistant/cubit/assistant_chrome_cubit.dart';
import 'package:mobile/features/assistant/view/assistant_settings_route_frame.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/settings/cubit/calendar_settings_cubit.dart';
import 'package:mobile/features/settings/cubit/finance_preferences_cubit.dart';
import 'package:mobile/features/settings/cubit/locale_cubit.dart';
import 'package:mobile/features/settings/cubit/theme_cubit.dart';
import 'package:mobile/features/settings/cubit/timezone_settings_cubit.dart';
import 'package:mobile/features/settings/view/experiments/experiments_settings_registry.dart';
import 'package:mobile/features/settings/view/settings_page.dart';
import 'package:mobile/features/settings/view/settings_search.dart';
import 'package:mobile/features/settings/view/settings_sidebar_nav.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_mini_nav_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_state.dart';
import 'package:mobile/features/shell/cubit/shell_title_override_cubit.dart';
import 'package:mobile/features/shell/view/shell_page.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mocktail/mocktail.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart' as supa;

import '../../../helpers/pump_app.dart';

class _Auth extends MockCubit<AuthState> implements AuthCubit {}

class _Workspaces extends MockCubit<WorkspaceState> implements WorkspaceCubit {}

class _Calendar extends MockCubit<CalendarSettingsState>
    implements CalendarSettingsCubit {}

class _Timezone extends MockCubit<TimezoneSettingsState>
    implements TimezoneSettingsCubit {}

class _Profile extends MockCubit<ShellProfileState>
    implements ShellProfileCubit {}

class _Permissions extends Mock implements WorkspacePermissionsRepository {}

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 12; i++) {
    await tester.pump(const Duration(milliseconds: 50));
  }
}

void main() {
  setUpAll(() {
    PackageInfo.setMockInitialValues(
      appName: 'Tuturuuu',
      packageName: 'com.tuturuuu.app',
      version: '1.0.0',
      buildNumber: '1',
      buildSignature: '',
    );
  });

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    SettingsShellFrame.clearAccessCache();
  });

  Future<({GoRouter router, Future<void> Function() dispose})> pumpShell(
    WidgetTester tester, {
    required Size size,
    required String initialLocation,
    double textScale = 1,
  }) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = size;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });

    final auth = _Auth();
    final workspaces = _Workspaces();
    final calendar = _Calendar();
    final timezone = _Timezone();
    final profile = _Profile();
    final permissions = _Permissions();
    final settings = SettingsRepository();
    final apps = AppTabCubit(settingsRepository: settings);
    final finance = FinancePreferencesCubit(settingsRepository: settings);
    final theme = ThemeCubit(settingsRepository: settings);
    final locale = LocaleCubit(settingsRepository: settings);
    final actions = ShellChromeActionsCubit();

    const authState = AuthState.authenticated(
      supa.User(
        id: 'user-1',
        appMetadata: {},
        userMetadata: {'full_name': 'Alex Rivera'},
        aud: 'authenticated',
        email: 'alex@example.com',
        emailConfirmedAt: '2026-01-01T00:00:00Z',
        createdAt: '2026-01-01T00:00:00Z',
      ),
    );
    const wsState = WorkspaceState(
      status: WorkspaceStatus.loaded,
      currentWorkspace: Workspace(id: 'ws-1', name: 'Tuturuuu Studio'),
      workspaces: [Workspace(id: 'ws-1', name: 'Tuturuuu Studio')],
      visibilityResolved: true,
    );
    whenListen(auth, const Stream<AuthState>.empty(), initialState: authState);
    whenListen(
      workspaces,
      const Stream<WorkspaceState>.empty(),
      initialState: wsState,
    );
    whenListen(
      calendar,
      const Stream<CalendarSettingsState>.empty(),
      initialState: const CalendarSettingsState(
        userLoaded: true,
        workspaceLoaded: true,
      ),
    );
    when(
      () => calendar.loadWorkspacePreference(any()),
    ).thenAnswer((_) async {});
    when(calendar.loadUserPreference).thenAnswer((_) async {});
    whenListen(
      timezone,
      const Stream<TimezoneSettingsState>.empty(),
      initialState: const TimezoneSettingsState(
        personal: 'Asia/Ho_Chi_Minh',
        workspace: 'Asia/Ho_Chi_Minh',
        loading: false,
        resolved: true,
        personalLoaded: true,
        workspaceLoaded: true,
      ),
    );
    whenListen(
      profile,
      const Stream<ShellProfileState>.empty(),
      initialState: const ShellProfileState(),
    );
    when(
      () => permissions.getPermissions(
        wsId: any(named: 'wsId'),
        userId: any(named: 'userId'),
      ),
    ).thenAnswer(
      (_) async =>
          const WorkspacePermissions(permissions: {}, isCreator: false),
    );

    final router = GoRouter(
      initialLocation: initialLocation,
      routes: [
        ShellRoute(
          builder: (context, state, child) => ShellPage(
            matchedLocation: state.uri.path,
            enableDebugLogs: false,
            child: child,
          ),
          routes: [
            GoRoute(
              path: Routes.home,
              builder: (_, _) => const SizedBox.shrink(),
            ),
            GoRoute(
              path: Routes.settings,
              builder: (_, _) =>
                  SettingsPage(permissionsRepository: permissions),
            ),
            GoRoute(
              path: Routes.settingsPreferences,
              builder: (_, _) => SettingsPage(
                section: SettingsSectionDestination.preferences,
                permissionsRepository: permissions,
              ),
            ),
            GoRoute(
              path: Routes.settingsExperiments,
              builder: (_, _) => SettingsPage(
                section: SettingsSectionDestination.experiments,
                permissionsRepository: permissions,
              ),
            ),
            GoRoute(
              path: Routes.settingsAppPath('assistant'),
              builder: (_, _) => const SettingsShellFrame(
                child: AssistantSettingsRouteFrame(
                  title: 'Mira AI',
                  locations: {'/settings/apps/assistant'},
                  child: Center(child: Text('Mira settings content')),
                ),
              ),
            ),
          ],
        ),
      ],
    );

    await apps.recordAppOrigin(Routes.home);
    await tester.pumpWidget(
      MultiBlocProvider(
        providers: [
          BlocProvider<AuthCubit>.value(value: auth),
          BlocProvider<WorkspaceCubit>.value(value: workspaces),
          BlocProvider<CalendarSettingsCubit>.value(value: calendar),
          BlocProvider<TimezoneSettingsCubit>.value(value: timezone),
          BlocProvider<ShellProfileCubit>.value(value: profile),
          BlocProvider.value(value: apps),
          BlocProvider.value(value: finance),
          BlocProvider.value(value: theme),
          BlocProvider.value(value: locale),
          BlocProvider.value(value: actions),
          BlocProvider(create: (_) => ShellMiniNavCubit()),
          BlocProvider(create: (_) => ShellTitleOverrideCubit()),
          BlocProvider(create: (_) => AssistantChromeCubit()),
        ],
        child: Builder(
          builder: (context) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: TextScaler.linear(textScale)),
            child: routedSorbetTestApp(
              router: router,
              locale: const Locale('en'),
            ),
          ),
        ),
      ),
    );
    await _settle(tester);

    return (
      router: router,
      dispose: () async {
        await tester.pumpWidget(const SizedBox.shrink());
        await tester.pump();
        router.dispose();
        await auth.close();
        await workspaces.close();
        await calendar.close();
        await timezone.close();
        await profile.close();
        await apps.close();
        await finance.close();
        await theme.close();
        await locale.close();
        await actions.close();
      },
    );
  }

  testWidgets('Mira AI desktop route retains Settings sidebar navigation', (
    tester,
  ) async {
    final handle = await pumpShell(
      tester,
      size: const Size(1280, 800),
      initialLocation: Routes.settingsAppPath('assistant'),
    );
    addTearDown(handle.dispose);

    final rail = find.byKey(const ValueKey('shell-navigation-rail'));
    expect(rail, findsOneWidget);
    expect(find.text('Mira settings content'), findsOneWidget);
    // Settings sidebar sections remain visible instead of collapsing to Back.
    expect(
      find.descendant(of: rail, matching: find.text('Appearance & Theme')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: rail, matching: find.text('General')),
      findsNWidgets(2),
    );
    expect(
      find.descendant(of: rail, matching: find.text('Mira AI')),
      findsWidgets,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'desktop search works from non-Profile sections and filters hidden items',
    (tester) async {
      final savedEntries = List<SettingsExperimentEntry>.of(
        experimentSettingsRegistry,
      );
      experimentSettingsRegistry.addAll([
        SettingsExperimentEntry(
          id: 'visible-exp',
          icon: LucideIcons.sparkles,
          titleBuilder: (_) => 'Visible Alpha',
          descriptionBuilder: (_) => 'Visible experiment',
          isEnabled: (_) => false,
          onChanged: (_, _) {},
          visible: (_) => true,
        ),
        SettingsExperimentEntry(
          id: 'secret-exp',
          icon: LucideIcons.sparkles,
          titleBuilder: (_) => 'Hidden Secret Toggle',
          descriptionBuilder: (_) => 'Must not appear in search',
          isEnabled: (_) => false,
          onChanged: (_, _) {},
          visible: (_) => false,
        ),
      ]);
      addTearDown(() {
        experimentSettingsRegistry
          ..clear()
          ..addAll(savedEntries);
      });

      final handle = await pumpShell(
        tester,
        size: const Size(1280, 800),
        initialLocation: Routes.settingsPreferences,
      );
      addTearDown(handle.dispose);

      // Persistent desktop search is rendered on General Preferences too.
      final searchField = find.byType(SettingsSearchField);
      expect(searchField, findsOneWidget);

      await tester.enterText(searchField, 'Hidden Secret Toggle');
      await _settle(tester);
      expect(find.byType(SettingsSearchResults), findsOneWidget);
      expect(
        find.descendant(
          of: find.byType(SettingsSearchResults),
          matching: find.text('Experiments'),
        ),
        findsNothing,
      );

      await tester.enterText(searchField, 'Visible Alpha');
      await _settle(tester);
      expect(
        find.descendant(
          of: find.byType(SettingsSearchResults),
          matching: find.text('Experiments'),
        ),
        findsOneWidget,
      );
      // Underlying section stays mounted (offstage) while searching so form
      // edits and scroll state are preserved when search is cleared.
      expect(find.byType(SettingsPage, skipOffstage: false), findsOneWidget);
      await tester.enterText(searchField, '');
      await _settle(tester);
      expect(find.byType(SettingsSearchResults), findsNothing);
      expect(find.byType(SettingsPage), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('mobile section list renders cleanly at text scale 2.0', (
    tester,
  ) async {
    final handle = await pumpShell(
      tester,
      size: const Size(320, 568),
      initialLocation: Routes.settings,
      textScale: 2,
    );
    addTearDown(handle.dispose);

    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('settings-section-experiments')),
      160,
      scrollable: find.byType(Scrollable).first,
    );
    await _settle(tester);
    await tester.tap(
      find.byKey(const ValueKey('settings-section-experiments')),
    );
    await _settle(tester);

    expect(
      handle.router.routerDelegate.currentConfiguration.last.matchedLocation,
      Routes.settingsExperiments,
    );
    expect(find.text('No experiments yet'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
