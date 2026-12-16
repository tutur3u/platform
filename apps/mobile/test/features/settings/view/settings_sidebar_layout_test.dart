import 'dart:async';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:bloc_test/bloc_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/router/settings_routes.dart';
import 'package:mobile/core/theme/sorbet/sorbet_preferences.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/user_profile.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/data/repositories/settings_repository.dart';
import 'package:mobile/data/repositories/workspace_permissions_repository.dart';
import 'package:mobile/features/apps/cubit/app_tab_cubit.dart';
import 'package:mobile/features/assistant/cubit/assistant_chrome_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/settings/cubit/calendar_settings_cubit.dart';
import 'package:mobile/features/settings/cubit/finance_preferences_cubit.dart';
import 'package:mobile/features/settings/cubit/locale_cubit.dart';
import 'package:mobile/features/settings/cubit/theme_cubit.dart';
import 'package:mobile/features/settings/cubit/timezone_settings_cubit.dart';
import 'package:mobile/features/settings/view/experiments/experiments_settings_registry.dart';
import 'package:mobile/features/settings/view/experiments/experiments_settings_section.dart';
import 'package:mobile/features/settings/view/settings_page.dart';
import 'package:mobile/features/settings/view/settings_section_header.dart';
import 'package:mobile/features/settings/view/settings_sections_catalog.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_state.dart';
import 'package:mobile/features/shell/cubit/shell_title_override_cubit.dart';
import 'package:mobile/features/shell/view/shell_mini_nav.dart';
import 'package:mobile/features/shell/view/shell_navigation_rail.dart';
import 'package:mobile/features/shell/view/shell_page.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mocktail/mocktail.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart' as supa;

import '../../../helpers/fake_sidebar_preferences.dart';
import '../../../helpers/pump_app.dart';

class _MockAuthCubit extends MockCubit<AuthState> implements AuthCubit {}

class _MockWorkspaceCubit extends MockCubit<WorkspaceState>
    implements WorkspaceCubit {}

class _MockCalendarSettingsCubit extends MockCubit<CalendarSettingsState>
    implements CalendarSettingsCubit {}

class _MockTimezoneSettingsCubit extends MockCubit<TimezoneSettingsState>
    implements TimezoneSettingsCubit {}

class _MockShellProfileCubit extends MockCubit<ShellProfileState>
    implements ShellProfileCubit {}

class _MockPermissionsRepository extends Mock
    implements WorkspacePermissionsRepository {}

Future<void> _loadFonts() async {
  for (final font in {
    'Roboto': 'assets/fonts/NotoSans.ttf',
    'NotoSans': 'assets/fonts/NotoSans.ttf',
    'MaterialIcons': 'fonts/MaterialIcons-Regular.otf',
    'packages/shadcn_flutter/LucideIcons':
        'packages/shadcn_flutter/lib/icons/LucideIcons.ttf',
    'LucideIcons': 'assets/fonts/lucide/LucideIcons.otf',
  }.entries) {
    await (FontLoader(font.key)..addFont(rootBundle.load(font.value))).load();
  }
}

class _LayoutHarness {
  _LayoutHarness({String initialLocation = Routes.settings}) {
    whenListen(
      auth,
      const Stream<AuthState>.empty(),
      initialState: const AuthState.authenticated(
        supa.User(
          id: 'user-1',
          appMetadata: {},
          userMetadata: {'full_name': 'Alex Rivera'},
          aud: 'authenticated',
          email: 'alex@example.com',
          createdAt: '2026-01-01T00:00:00Z',
        ),
      ),
    );
    when(() => auth.isClosed).thenReturn(false);
    whenListen(
      workspaces,
      const Stream<WorkspaceState>.empty(),
      initialState: const WorkspaceState(
        status: WorkspaceStatus.loaded,
        currentWorkspace: Workspace(id: 'ws-1', name: 'Tuturuuu Studio'),
        workspaces: [Workspace(id: 'ws-1', name: 'Tuturuuu Studio')],
      ),
    );
    when(() => workspaces.hasAuthenticatedActor).thenReturn(true);
    when(
      () => workspaces.loadWorkspaces(forceRefresh: any(named: 'forceRefresh')),
    ).thenAnswer((_) async {});
    when(workspaces.refreshLimits).thenAnswer((_) async {});
    when(workspaces.refreshHiddenWorkspaces).thenAnswer((_) async {});
    whenListen(
      profile,
      const Stream<ShellProfileState>.empty(),
      initialState: const ShellProfileState(
        profile: UserProfile(
          id: 'user-1',
          displayName: 'Alex Rivera',
          email: 'alex@example.com',
        ),
      ),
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

    router = GoRouter(
      initialLocation: initialLocation,
      routes: [
        ShellRoute(
          builder: (_, state, child) => ShellPage(
            matchedLocation: state.uri.path,
            enableDebugLogs: false,
            homePageBuilder: (_) => const Center(child: Text('home-route')),
            child: child,
          ),
          routes: [
            GoRoute(
              path: Routes.home,
              builder: (_, _) => const Center(child: Text('home-route')),
            ),
            GoRoute(
              path: Routes.settings,
              builder: (_, _) =>
                  SettingsPage(permissionsRepository: permissions),
            ),
            ...settingsRoutes().where(
              (r) =>
                  (r as GoRoute).path != Routes.settingsPreferences &&
                  r.path != Routes.settingsNotifications &&
                  r.path != Routes.settingsPrivacy &&
                  r.path != Routes.settingsExperiments &&
                  r.path != Routes.settingsAbout &&
                  r.path != Routes.settingsApps,
            ),
            GoRoute(
              path: Routes.settingsPreferences,
              builder: (_, _) => SettingsPage(
                section: SettingsSectionDestination.preferences,
                permissionsRepository: permissions,
              ),
            ),
            GoRoute(
              path: Routes.settingsNotifications,
              builder: (_, _) => SettingsPage(
                section: SettingsSectionDestination.notifications,
                permissionsRepository: permissions,
              ),
            ),
            GoRoute(
              path: Routes.settingsPrivacy,
              builder: (_, _) => SettingsPage(
                section: SettingsSectionDestination.privacy,
                permissionsRepository: permissions,
              ),
            ),
            GoRoute(
              path: Routes.settingsApps,
              builder: (_, _) => SettingsPage(
                section: SettingsSectionDestination.apps,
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
              path: Routes.settingsAbout,
              builder: (_, _) => SettingsPage(
                section: SettingsSectionDestination.about,
                permissionsRepository: permissions,
              ),
            ),
          ],
        ),
      ],
    );
  }

  final auth = _MockAuthCubit();
  final workspaces = _MockWorkspaceCubit();
  final calendar = _MockCalendarSettingsCubit();
  final timezone = _MockTimezoneSettingsCubit();
  final profile = _MockShellProfileCubit();
  final permissions = _MockPermissionsRepository();
  final settingsRepo = SettingsRepository();
  late final tabs = AppTabCubit(settingsRepository: settingsRepo);
  late final finance = FinancePreferencesCubit(
    settingsRepository: settingsRepo,
  );
  late final theme = ThemeCubit(settingsRepository: settingsRepo);
  late final locale = LocaleCubit(settingsRepository: settingsRepo);
  final actions = ShellChromeActionsCubit();
  late final GoRouter router;

  Future<void> pump(WidgetTester tester, {required Size size}) async {
    tester.view
      ..physicalSize = size
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(
      MultiBlocProvider(
        providers: [
          BlocProvider<AuthCubit>.value(value: auth),
          BlocProvider<WorkspaceCubit>.value(value: workspaces),
          BlocProvider<CalendarSettingsCubit>.value(value: calendar),
          BlocProvider<TimezoneSettingsCubit>.value(value: timezone),
          BlocProvider<ShellProfileCubit>.value(value: profile),
          BlocProvider<AppTabCubit>.value(value: tabs),
          BlocProvider<FinancePreferencesCubit>.value(value: finance),
          BlocProvider<ThemeCubit>.value(value: theme),
          BlocProvider<LocaleCubit>.value(value: locale),
          BlocProvider<ShellChromeActionsCubit>.value(value: actions),
          BlocProvider(create: (_) => ShellMiniNavCubit()),
          BlocProvider(create: (_) => ShellTitleOverrideCubit()),
          BlocProvider(create: (_) => AssistantChromeCubit()),
        ],
        child: RepaintBoundary(
          key: const ValueKey('settings-layout-capture'),
          child: routedSorbetTestApp(
            router: router,
            locale: const Locale('en'),
          ),
        ),
      ),
    );
    for (var i = 0; i < 12; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }
  }

  Future<void> dispose(WidgetTester tester) async {
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
    router.dispose();
    await auth.close();
    await workspaces.close();
    await calendar.close();
    await timezone.close();
    await profile.close();
    await tabs.close();
    await finance.close();
    await theme.close();
    await locale.close();
    await actions.close();
  }
}

Future<void> _capture(WidgetTester tester, String name) async {
  final dir = Platform.environment['SETTINGS_RENDER_DIR'];
  if (dir == null || dir.isEmpty) return;
  await tester.runAsync(() async {
    final boundary = tester.renderObject<RenderRepaintBoundary>(
      find.byKey(const ValueKey('settings-layout-capture')),
    );
    final image = await boundary.toImage();
    final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
    await Directory(dir).create(recursive: true);
    await File('$dir/$name.png').writeAsBytes(bytes!.buffer.asUint8List());
    image.dispose();
  });
}

void main() {
  useFakeSidebarPreferences();

  setUpAll(() async {
    TestWidgetsFlutterBinding.ensureInitialized();
    SharedPreferences.setMockInitialValues({});
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
      ..setMockMethodCallHandler(
        const MethodChannel('mobile/shell_back'),
        (_) async => null,
      )
      ..setMockMethodCallHandler(
        const MethodChannel('com.llfbandit.app_links/events'),
        (_) async => null,
      );
    await supa.Supabase.initialize(
      url: 'https://example.supabase.co',
      publishableKey: 'test-anon-key',
    );
    await _loadFonts();
  });

  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets(
    'desktop uses unified main sidebar with single-column main content',
    (tester) async {
      final h = _LayoutHarness();
      addTearDown(() => h.dispose(tester));

      await h.pump(tester, size: const Size(1280, 800));

      // Unified main sidebar is present and populated via ShellMiniNav.
      final rail = find.byKey(const ValueKey('shell-navigation-rail'));
      expect(rail, findsOneWidget);
      expect(
        find.descendant(
          of: rail,
          matching: find.byKey(const ValueKey('shell-dock-back')),
        ),
        findsOneWidget,
      );
      expect(
        find.descendant(of: rail, matching: find.text('Preferences')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: rail, matching: find.text('Experiments')),
        findsOneWidget,
      );
      expect(find.byType(SettingsSectionHeader), findsOneWidget);
      await _capture(tester, 'after_desktop_profile');

      // Switch to General Preferences via the sidebar -> single readable
      // column.
      await tester.tap(
        find.descendant(of: rail, matching: find.text('General')).first,
      );
      for (var i = 0; i < 10; i++) {
        await tester.pump(const Duration(milliseconds: 50));
      }
      expect(
        h.router.routerDelegate.currentConfiguration.uri.path,
        Routes.settingsPreferences,
      );
      expect(find.text('Personal timezone'), findsOneWidget);
      expect(find.text('Haptic feedback'), findsOneWidget);

      // Verify single-column layout: Time zone and Interaction stack vertically
      // (same left edge, not side-by-side in 2 columns).
      final langRect = tester.getRect(
        find.byKey(const ValueKey('settings-language-row')),
      );
      final hapticsRect = tester.getRect(
        find.byKey(const ValueKey('settings-haptics-row')),
      );
      expect(hapticsRect.left, closeTo(langRect.left, 2));
      expect(hapticsRect.top, greaterThan(langRect.bottom));
      await _capture(tester, 'after_desktop_general');

      // Switch to Experiments via the sidebar (scroll the sidebar first).
      final railScroll = find
          .descendant(of: rail, matching: find.byType(Scrollable))
          .first;
      await tester.scrollUntilVisible(
        find.descendant(of: rail, matching: find.text('Experiments')),
        200,
        scrollable: railScroll,
      );
      await tester.tap(
        find.descendant(of: rail, matching: find.text('Experiments')),
      );
      for (var i = 0; i < 10; i++) {
        await tester.pump(const Duration(milliseconds: 50));
      }
      expect(
        h.router.routerDelegate.currentConfiguration.uri.path,
        Routes.settingsExperiments,
      );
      expect(
        find.byKey(const ValueKey('settings-experiments-empty')),
        findsOneWidget,
      );
      await _capture(tester, 'after_desktop_experiments');

      // Switch to Notifications and Privacy & Offline via sidebar.
      await tester.scrollUntilVisible(
        find.descendant(of: rail, matching: find.text('Notifications')),
        -200,
        scrollable: railScroll,
      );
      await tester.tap(
        find.descendant(of: rail, matching: find.text('Notifications')),
      );
      for (var i = 0; i < 8; i++) {
        await tester.pump(const Duration(milliseconds: 50));
      }
      expect(
        h.router.routerDelegate.currentConfiguration.uri.path,
        Routes.settingsNotifications,
      );
      expect(find.text('Reminders'), findsOneWidget);

      await tester.scrollUntilVisible(
        find.descendant(of: rail, matching: find.text('Privacy & Offline')),
        200,
        scrollable: railScroll,
      );
      await tester.tap(
        find.descendant(of: rail, matching: find.text('Privacy & Offline')),
      );
      for (var i = 0; i < 8; i++) {
        await tester.pump(const Duration(milliseconds: 50));
      }
      expect(
        h.router.routerDelegate.currentConfiguration.uri.path,
        Routes.settingsPrivacy,
      );
      expect(
        find.byKey(const ValueKey('settings-offline-row')),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('mobile renders section list page and pushes detail pages', (
    tester,
  ) async {
    final h = _LayoutHarness();
    addTearDown(() => h.dispose(tester));

    await h.pump(tester, size: const Size(390, 844));

    // No sidebar rail on phones; section list is shown instead.
    expect(find.byKey(const ValueKey('shell-navigation-rail')), findsNothing);
    expect(find.byType(ShellNavigationRail), findsNothing);
    expect(find.byKey(const ValueKey('settings-profile-row')), findsOneWidget);
    expect(
      find.byKey(const ValueKey('settings-appearance-row')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('settings-section-general')),
      findsOneWidget,
    );
    await _capture(tester, 'after_mobile_section_list');

    // Tap General -> pushes General detail page.
    await tester.ensureVisible(
      find.byKey(const ValueKey('settings-section-general')),
    );
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('settings-section-general')));
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }
    expect(
      h.router.routerDelegate.currentConfiguration.last.matchedLocation,
      Routes.settingsPreferences,
    );
    expect(find.text('Personal timezone'), findsOneWidget);
    await _capture(tester, 'after_mobile_general_detail');

    // Dock Back pops back to the section list.
    await tester.tap(find.byKey(const ValueKey('shell-dock-back')));
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }
    expect(
      h.router.routerDelegate.currentConfiguration.last.matchedLocation,
      Routes.settings,
    );

    // Scroll to Experiments (well above the floating dock) and push it.
    final mobileScroll = find.byType(Scrollable).first;
    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('settings-section-experiments')),
      200,
      scrollable: mobileScroll,
    );
    tester
        .state<ScrollableState>(mobileScroll)
        .position
        .jumpTo(
          tester.state<ScrollableState>(mobileScroll).position.maxScrollExtent,
        );
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }
    await tester.tap(
      find.byKey(const ValueKey('settings-section-experiments')),
    );
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }
    expect(
      h.router.routerDelegate.currentConfiguration.last.matchedLocation,
      Routes.settingsExperiments,
    );
    expect(
      find.byKey(const ValueKey('settings-experiments-empty')),
      findsOneWidget,
    );
    await _capture(tester, 'after_mobile_experiments_detail');
    expect(tester.takeException(), isNull);
  });

  testWidgets('ExperimentsSettingsSection renders registered toggles', (
    tester,
  ) async {
    var enabled = false;
    await tester.pumpWidget(
      sorbetTestApp(
        sorbet: const SorbetTheme(),
        home: Scaffold(
          body: StatefulBuilder(
            builder: (context, setState) => ExperimentsSettingsSection(
              entries: [
                SettingsExperimentEntry(
                  id: 'lumen',
                  icon: LucideIcons.sparkles,
                  titleBuilder: (_) => 'Lumen',
                  descriptionBuilder: (_) =>
                      'Try the experimental Lumen workspace experience.',
                  badgeBuilder: (_) => 'Beta',
                  isEnabled: (_) => enabled,
                  onChanged: (_, next) => setState(() => enabled = next),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final row = find.byKey(const ValueKey('settings-experiment-lumen'));
    expect(row, findsOneWidget);
    expect(find.text('Lumen'), findsOneWidget);
    expect(find.text('Beta'), findsOneWidget);
    expect(enabled, isFalse);

    await tester.tap(row);
    await tester.pumpAndSettle();
    expect(enabled, isTrue);
    expect(tester.takeException(), isNull);
  });

  test(
    'settingsSectionForLocation maps every section and nested child route',
    () {
      expect(
        settingsSectionForLocation(Routes.settings),
        SettingsSectionId.profile,
      );
      expect(
        settingsSectionForLocation(Routes.settingsProfile),
        SettingsSectionId.profile,
      );
      expect(
        settingsSectionForLocation(Routes.settingsSession),
        SettingsSectionId.security,
      );
      expect(
        settingsSectionForLocation(Routes.settingsAccountSecurity),
        SettingsSectionId.sessions,
      );
      expect(
        settingsSectionForLocation(Routes.settingsAccounts),
        SettingsSectionId.accounts,
      );
      expect(
        settingsSectionForLocation(Routes.settingsAppearance),
        SettingsSectionId.appearance,
      );
      expect(
        settingsSectionForLocation(Routes.settingsPreferences),
        SettingsSectionId.general,
      );
      expect(
        settingsSectionForLocation(Routes.settingsNotifications),
        SettingsSectionId.notifications,
      );
      expect(
        settingsSectionForLocation(Routes.settingsReminders),
        SettingsSectionId.notifications,
      );
      expect(
        settingsSectionForLocation(Routes.settingsPrivacy),
        SettingsSectionId.privacy,
      );
      expect(
        settingsSectionForLocation(Routes.settingsOffline),
        SettingsSectionId.privacy,
      );
      expect(
        settingsSectionForLocation(Routes.settingsOfflineModulePath('finance')),
        SettingsSectionId.privacy,
      );
      expect(
        settingsSectionForLocation(Routes.settingsAppPath('assistant')),
        SettingsSectionId.mira,
      );
      expect(
        settingsSectionForLocation(Routes.settingsAppPath('calendar')),
        SettingsSectionId.apps,
      );
      expect(
        settingsSectionForLocation(Routes.settingsWorkspaceMembers),
        SettingsSectionId.workspace,
      );
      expect(
        settingsSectionForLocation(Routes.settingsExperiments),
        SettingsSectionId.experiments,
      );
      expect(
        settingsSectionForLocation(Routes.settingsMobileVersions),
        SettingsSectionId.infrastructure,
      );
      expect(
        settingsSectionForLocation(Routes.settingsWhatsNew),
        SettingsSectionId.about,
      );
    },
  );
}
