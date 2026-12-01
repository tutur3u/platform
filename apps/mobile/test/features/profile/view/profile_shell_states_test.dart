import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/data/models/stored_auth_account.dart';
import 'package:mobile/data/models/user_profile.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/data/repositories/profile_repository.dart';
import 'package:mobile/data/repositories/settings_repository.dart';
import 'package:mobile/features/apps/cubit/app_tab_cubit.dart';
import 'package:mobile/features/assistant/cubit/assistant_chrome_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/profile/cubit/profile_cubit.dart';
import 'package:mobile/features/profile/view/profile_identity_header.dart';
import 'package:mobile/features/profile/view/profile_overview_page.dart';
import 'package:mobile/features/profile/view/profile_page.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_state.dart';
import 'package:mobile/features/shell/cubit/shell_title_override_cubit.dart';
import 'package:mobile/features/shell/view/shell_mini_nav.dart';
import 'package:mobile/features/shell/view/shell_page.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mocktail/mocktail.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart' as supa;

import '../../../helpers/fake_sidebar_preferences.dart';
import '../../../helpers/mobile_screen_test_harness.dart';
import '../../../helpers/pump_app.dart';

class _FakeProfileRepository extends Mock implements ProfileRepository {}

typedef _ProfileShellHandle = ({
  GoRouter router,
  ScreenMockShellProfileCubit shellProfile,
});

String _currentPath(_ProfileShellHandle handle) =>
    handle.router.routerDelegate.currentConfiguration.last.matchedLocation;

Future<_ProfileShellHandle> _mountProfileShell(
  WidgetTester tester, {
  required Locale locale,
  required UserProfile initialProfile,
  required _FakeProfileRepository repository,
}) async {
  SharedPreferences.setMockInitialValues({});
  tester.view
    ..physicalSize = standardPhoneSize
    ..devicePixelRatio = 1;
  addTearDown(tester.view.reset);

  const backChannel = MethodChannel('mobile/shell_back');
  tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
    backChannel,
    (_) async => null,
  );
  addTearDown(
    () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      backChannel,
      null,
    ),
  );

  final auth = ScreenMockAuthCubit();
  final workspace = ScreenMockWorkspaceCubit();
  final shellProfile = ScreenMockShellProfileCubit();
  final tabs = AppTabCubit(settingsRepository: SettingsRepository());
  final chromeActions = ShellChromeActionsCubit();

  final user = supa.User(
    id: initialProfile.id,
    appMetadata: const {},
    userMetadata: {'full_name': initialProfile.fullName},
    aud: 'authenticated',
    email: initialProfile.email,
    createdAt: '2026-01-01T00:00:00Z',
  );
  final authState = AuthState.authenticated(user).copyWith(
    activeAccountId: initialProfile.id,
    accounts: [
      StoredAuthAccount(
        id: initialProfile.id,
        refreshToken: '',
        lastActiveAt: 1,
        addedAt: 1,
        displayName: initialProfile.displayName,
        email: initialProfile.email,
      ),
    ],
  );
  when(() => auth.isClosed).thenReturn(false);
  when(() => auth.state).thenReturn(authState);
  when(() => auth.stream).thenAnswer((_) => const Stream<AuthState>.empty());

  const personalWorkspace = Workspace(
    id: 'ws-personal-profile',
    name: 'Personal',
    personal: true,
  );
  const workspaceState = WorkspaceState(
    status: WorkspaceStatus.loaded,
    currentWorkspace: personalWorkspace,
    workspaces: [personalWorkspace],
  );
  when(() => workspace.state).thenReturn(workspaceState);
  when(
    () => workspace.stream,
  ).thenAnswer((_) => const Stream<WorkspaceState>.empty());
  when(() => workspace.hasAuthenticatedActor).thenReturn(true);
  when(
    () => workspace.loadWorkspaces(forceRefresh: any(named: 'forceRefresh')),
  ).thenAnswer((_) async {});

  final shellProfileState = ShellProfileState(
    userId: initialProfile.id,
    profile: initialProfile,
  );
  when(() => shellProfile.state).thenReturn(shellProfileState);
  when(
    () => shellProfile.stream,
  ).thenAnswer((_) => const Stream<ShellProfileState>.empty());
  when(
    () => shellProfile.applyExternalProfile(
      any(),
      lastUpdatedAt: any(named: 'lastUpdatedAt'),
      isFromCache: any(named: 'isFromCache'),
    ),
  ).thenAnswer((_) async {});
  when(
    () => shellProfile.loadFromAuthenticatedUser(
      any(),
      forceRefresh: any(named: 'forceRefresh'),
    ),
  ).thenAnswer((_) async {});

  final router = GoRouter(
    initialLocation: Routes.profileRoot,
    routes: [
      ShellRoute(
        builder: (_, state, child) => ShellPage(
          matchedLocation: state.uri.path,
          enableDebugLogs: false,
          homePageBuilder: (_) => const SizedBox.shrink(),
          assistantPageBuilder: (_) => const SizedBox.shrink(),
          profilePageBuilder: (token) => ProfileOverviewPage(
            replayToken: token,
            cacheUserId: () => initialProfile.id,
          ),
          child: child,
        ),
        routes: [
          GoRoute(
            path: Routes.profileRoot,
            builder: (_, _) => const SizedBox.shrink(),
          ),
          GoRoute(
            path: Routes.settingsProfile,
            builder: (_, _) =>
                routedTestPage(ProfilePage(profileRepository: repository)),
          ),
          for (final route in const [
            Routes.settings,
            Routes.settingsAppearance,
            Routes.settingsReminders,
            Routes.settingsSession,
            Routes.settingsFeedback,
            Routes.settingsAbout,
            Routes.settingsAccounts,
            Routes.settingsAccountSecurity,
          ])
            GoRoute(
              path: route,
              builder: (_, _) => Center(child: Text('Route $route')),
            ),
        ],
      ),
    ],
  );

  addTearDown(() async {
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
    router.dispose();
    await Future.wait([
      auth.close(),
      workspace.close(),
      shellProfile.close(),
      tabs.close(),
      chromeActions.close(),
    ]);
  });

  await tester.pumpWidget(
    MultiBlocProvider(
      providers: [
        BlocProvider<AuthCubit>.value(value: auth),
        BlocProvider<WorkspaceCubit>.value(value: workspace),
        BlocProvider<ShellProfileCubit>.value(value: shellProfile),
        BlocProvider<AppTabCubit>.value(value: tabs),
        BlocProvider<ShellChromeActionsCubit>.value(value: chromeActions),
        BlocProvider(create: (_) => AssistantChromeCubit()),
        BlocProvider(create: (_) => ShellMiniNavCubit()),
        BlocProvider(create: (_) => ShellTitleOverrideCubit()),
      ],
      child: routedSorbetTestApp(router: router, locale: locale),
    ),
  );
  await pumpScreenFrames(tester);
  return (router: router, shellProfile: shellProfile);
}

void main() {
  useFakeSidebarPreferences();
  setUpAll(() async {
    registerFallbackValue(const UserProfile(id: 'fallback-profile'));
    registerFallbackValue(screenTestUser);
    await initScreenTestSupabase();
  });
  setUp(ProfileCubit.clearMemoryCache);

  for (final locale in const [Locale('en'), Locale('vi')]) {
    testWidgets(
      '${locale.languageCode} profile overview displays user data, routes '
      'entry points, and edits profile through real cubit in the shell',
      (tester) async {
        const actorId = 'profile-shell-actor';
        var storedProfile = UserProfile(
          id: actorId,
          displayName: 'An Pham',
          fullName: 'An Minh Pham',
          email: 'an.pham@tuturuuu.com',
          bio: 'Building calm workflows',
          createdAt: DateTime(2025, 3, 15),
        );

        final repo = _FakeProfileRepository();
        when(repo.getCurrentUserIdSync).thenReturn(actorId);
        when(
          repo.getCachedProfile,
        ).thenAnswer((_) async => (profile: null, fetchedAt: null));
        when(
          repo.getProfile,
        ).thenAnswer((_) async => (profile: storedProfile, error: null));
        when(() => repo.saveCachedProfile(any())).thenAnswer((_) async {});

        final savedDisplayNames = <String>[];
        when(() => repo.updateDisplayName(any())).thenAnswer((call) async {
          final next = call.positionalArguments.single as String;
          savedDisplayNames.add(next);
          storedProfile = storedProfile.copyWith(displayName: next);
          return (success: true, error: null);
        });

        final handle = await _mountProfileShell(
          tester,
          locale: locale,
          initialProfile: storedProfile,
          repository: repo,
        );

        final l10n = screenL10n(tester);
        expect(l10n.localeName, locale.languageCode);
        expectSingleTopNavbarAndDockBack(tester, expectDockBack: false);

        final identity = find.byKey(const ValueKey('profile-identity'));
        expect(identity, findsOneWidget);
        expect(
          find.descendant(of: identity, matching: find.text('An Pham')),
          findsOneWidget,
        );
        expect(
          find.descendant(
            of: identity,
            matching: find.text('an.pham@tuturuuu.com'),
          ),
          findsOneWidget,
        );
        expect(
          find.byKey(const ValueKey('profile-identity-bio')),
          findsOneWidget,
        );
        expect(find.text('Building calm workflows'), findsOneWidget);

        await expectReachableAboveFloatingDock(
          tester,
          find.byKey(const ValueKey('profile-delete-account')),
        );
        expect(find.text(l10n.settingsSignOut), findsOneWidget);
        expect(find.text(l10n.settingsDeleteAccount), findsOneWidget);

        final list = find.descendant(
          of: find.byType(ProfileOverviewPage),
          matching: find.byType(Scrollable),
        );
        await tester.scrollUntilVisible(
          find.byKey(const ValueKey('profile-link-settings')),
          -200,
          scrollable: list.first,
        );
        await tester.tap(find.byKey(const ValueKey('profile-link-settings')));
        await pumpScreenFrames(tester);
        expect(_currentPath(handle), Routes.settings);
        expectSingleTopNavbarAndDockBack(tester);

        await tester.tap(find.byKey(const ValueKey('shell-dock-back')));
        await pumpScreenFrames(tester);
        expect(_currentPath(handle), Routes.profileRoot);

        await tester.scrollUntilVisible(
          find.byKey(profileEditIdentityKey),
          -240,
          scrollable: list.first,
        );
        expect(find.byTooltip(l10n.settingsProfileEdit), findsOneWidget);
        await tester.tap(find.byKey(profileEditIdentityKey));
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('profile-display-name-row')),
        );

        expect(_currentPath(handle), Routes.settingsProfile);
        expectSingleTopNavbarAndDockBack(tester);
        expect(find.text('An Pham'), findsWidgets);
        expect(find.text('An Minh Pham'), findsOneWidget);
        expect(find.text('an.pham@tuturuuu.com'), findsWidgets);
        expect(
          find.byKey(const ValueKey('profile-full-name-row')),
          findsOneWidget,
        );
        expect(find.byKey(const ValueKey('profile-email-row')), findsOneWidget);

        await tester.tap(
          find.byKey(const ValueKey('profile-display-name-row')),
        );
        await pumpScreenFrames(tester);
        expect(find.text(l10n.profileSave), findsOneWidget);

        final field = find.byType(EditableText);
        await tester.enterText(field, '   ');
        await tester.pump();
        await tester.tap(find.text(l10n.profileSave));
        await tester.pump();
        expect(find.text(l10n.profileDisplayNameRequired), findsOneWidget);
        expect(savedDisplayNames, isEmpty);

        await tester.enterText(field, 'An Tran');
        await tester.pump();
        await tester.tap(find.text(l10n.profileSave));
        await pumpUntilCondition(tester, () => savedDisplayNames.isNotEmpty);
        await pumpScreenFrames(tester);

        expect(savedDisplayNames, ['An Tran']);
        expect(find.text('An Tran'), findsWidgets);
        verify(
          () => handle.shellProfile.applyExternalProfile(
            any(
              that: isA<UserProfile>().having(
                (p) => p.displayName,
                'displayName',
                'An Tran',
              ),
            ),
            lastUpdatedAt: any(named: 'lastUpdatedAt'),
            isFromCache: any(named: 'isFromCache'),
          ),
        ).called(greaterThanOrEqualTo(1));

        await tester.drainShadToastTimers();
        await pumpScreenFrames(tester);
        await tester.tap(find.byKey(const ValueKey('shell-dock-back')));
        await pumpScreenFrames(tester);
        expect(_currentPath(handle), Routes.profileRoot);
        expectNoLayoutOrFrameworkErrors(tester);
      },
    );
  }
}
