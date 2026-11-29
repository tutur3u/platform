import 'package:bloc_test/bloc_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/cache/cache_store.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/icons/app_icons.dart';
import 'package:mobile/data/models/user_profile.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/data/repositories/settings_repository.dart';
import 'package:mobile/features/apps/cubit/app_tab_cubit.dart';
import 'package:mobile/features/assistant/cubit/assistant_chrome_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_state.dart';
import 'package:mobile/features/shell/cubit/shell_title_override_cubit.dart';
import 'package:mobile/features/shell/view/mobile_section_app_bar.dart';
import 'package:mobile/features/shell/view/persistent_shell_dock.dart';
import 'package:mobile/features/shell/view/shell_dock_action_button.dart';
import 'package:mobile/features/shell/view/shell_mini_nav.dart';
import 'package:mobile/features/shell/view/shell_page.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:mocktail/mocktail.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart' as supa;

import 'pump_app.dart';

class ScreenMockAuthCubit extends MockCubit<AuthState> implements AuthCubit {}

class ScreenMockWorkspaceCubit extends MockCubit<WorkspaceState>
    implements WorkspaceCubit {}

class ScreenMockShellProfileCubit extends MockCubit<ShellProfileState>
    implements ShellProfileCubit {}

const Size compactPhoneSize = Size(320, 568);
const Size standardPhoneSize = Size(390, 844);

const Workspace screenTestWorkspace = Workspace(
  id: 'ws-screen-test',
  name: 'Studio Workspace',
);

const supa.User screenTestUser = supa.User(
  id: 'user-screen-test',
  appMetadata: {},
  userMetadata: {'full_name': 'Minh Nguyen'},
  aud: 'authenticated',
  email: 'minh@tuturuuu.com',
  createdAt: '2026-01-01T00:00:00Z',
);

const AuthState screenTestAuthState = AuthState.authenticated(screenTestUser);

const WorkspaceState screenTestWorkspaceState = WorkspaceState(
  status: WorkspaceStatus.loaded,
  currentWorkspace: screenTestWorkspace,
  workspaces: [screenTestWorkspace],
);

const ShellProfileState screenTestProfileState = ShellProfileState(
  profile: UserProfile(
    id: 'user-screen-test',
    displayName: 'Minh Nguyen',
    email: 'minh@tuturuuu.com',
  ),
);

/// Initializes Supabase and CacheStore once per test file in the root zone.
Future<void> initScreenTestSupabase() async {
  TestWidgetsFlutterBinding.ensureInitialized();
  SharedPreferences.setMockInitialValues({});
  TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
      .setMockMethodCallHandler(
        const MethodChannel('com.llfbandit.app_links/events'),
        (_) async => null,
      );
  await supa.Supabase.initialize(
    url: 'https://example.supabase.co',
    publishableKey: 'test-anon-key',
  );
  await CacheStore.instance.init();
}

class ScreenShellHandle {
  ScreenShellHandle({
    required this.router,
    required this.auth,
    required this.workspace,
    required this.profile,
    required this.tabs,
    required this.chromeActions,
  });

  final GoRouter router;
  final ScreenMockAuthCubit auth;
  final ScreenMockWorkspaceCubit workspace;
  final ScreenMockShellProfileCubit profile;
  final AppTabCubit tabs;
  final ShellChromeActionsCubit chromeActions;

  bool _disposed = false;

  String get currentPath =>
      router.routerDelegate.currentConfiguration.last.matchedLocation;

  Future<void> dispose(WidgetTester tester) async {
    if (_disposed) return;
    _disposed = true;
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
    router.dispose();
    await auth.close();
    await workspace.close();
    await profile.close();
    await tabs.close();
    await chromeActions.close();
  }
}

Future<ScreenShellHandle> pumpScreenInShell(
  WidgetTester tester, {
  required String initialLocation,
  required List<RouteBase> routes,
  Locale locale = const Locale('en'),
  Size surfaceSize = standardPhoneSize,
  double textScale = 1.0,
  AuthState authState = screenTestAuthState,
  WorkspaceState workspaceState = screenTestWorkspaceState,
  ShellProfileState profileState = screenTestProfileState,
  Widget Function(Widget child)? wrapProviders,
  WidgetBuilder? notificationsPageBuilder,
  Map<String, Object> initialPrefs = const {},
}) async {
  SharedPreferences.setMockInitialValues(initialPrefs);

  tester.view
    ..physicalSize = surfaceSize
    ..devicePixelRatio = 1;
  tester.platformDispatcher.textScaleFactorTestValue = textScale;
  addTearDown(() {
    tester.view.resetPhysicalSize();
    tester.view.resetDevicePixelRatio();
    tester.platformDispatcher.clearTextScaleFactorTestValue();
  });

  const backChannel = MethodChannel('mobile/shell_back');
  const linksChannel = MethodChannel('com.llfbandit.app_links/events');
  tester.binding.defaultBinaryMessenger
    ..setMockMethodCallHandler(backChannel, (_) async => null)
    ..setMockMethodCallHandler(linksChannel, (_) async => null);
  addTearDown(() {
    tester.binding.defaultBinaryMessenger
      ..setMockMethodCallHandler(backChannel, null)
      ..setMockMethodCallHandler(linksChannel, null);
  });

  final auth = ScreenMockAuthCubit();
  final workspace = ScreenMockWorkspaceCubit();
  final profile = ScreenMockShellProfileCubit();
  final tabs = AppTabCubit(settingsRepository: SettingsRepository());
  final chromeActions = ShellChromeActionsCubit();

  whenListen(auth, const Stream<AuthState>.empty(), initialState: authState);
  whenListen(
    workspace,
    const Stream<WorkspaceState>.empty(),
    initialState: workspaceState,
  );
  when(
    () => workspace.hasAuthenticatedActor,
  ).thenReturn(authState.status == AuthStatus.authenticated);
  when(
    () => workspace.loadWorkspaces(forceRefresh: any(named: 'forceRefresh')),
  ).thenAnswer((_) async {});
  when(workspace.refreshLimits).thenAnswer((_) async {});
  when(workspace.refreshHiddenWorkspaces).thenAnswer((_) async {});
  whenListen(
    profile,
    const Stream<ShellProfileState>.empty(),
    initialState: profileState,
  );

  final configured = routes.whereType<GoRoute>().map((r) => r.path).toSet();
  final allRoutes = <RouteBase>[
    ...routes,
    for (final (path, label) in const [
      (Routes.home, 'home-route'),
      (Routes.apps, 'apps-route'),
      (Routes.profileRoot, 'profile-route'),
    ])
      if (!configured.contains(path))
        GoRoute(
          path: path,
          builder: (_, _) => Center(child: Text(label)),
        ),
  ];

  final router = GoRouter(
    initialLocation: initialLocation,
    routes: [
      ShellRoute(
        builder: (_, state, child) => ShellPage(
          matchedLocation: state.uri.path,
          enableDebugLogs: false,
          homePageBuilder: (_) => const Center(child: Text('home-route')),
          assistantPageBuilder: (_) => const SizedBox.shrink(),
          notificationsPageBuilder: notificationsPageBuilder,
          profilePageBuilder: (_) => const Center(child: Text('profile-route')),
          child: child,
        ),
        routes: allRoutes,
      ),
    ],
  );

  final handle = ScreenShellHandle(
    router: router,
    auth: auth,
    workspace: workspace,
    profile: profile,
    tabs: tabs,
    chromeActions: chromeActions,
  );
  addTearDown(() => handle.dispose(tester));

  final app = MultiBlocProvider(
    providers: [
      BlocProvider<AuthCubit>.value(value: auth),
      BlocProvider<WorkspaceCubit>.value(value: workspace),
      BlocProvider<ShellProfileCubit>.value(value: profile),
      BlocProvider<AppTabCubit>.value(value: tabs),
      BlocProvider<ShellChromeActionsCubit>.value(value: chromeActions),
      BlocProvider(create: (_) => AssistantChromeCubit()),
      BlocProvider(create: (_) => ShellMiniNavCubit()),
      BlocProvider(create: (_) => ShellTitleOverrideCubit()),
    ],
    child: routedSorbetTestApp(router: router, locale: locale),
  );
  await tester.pumpWidget(wrapProviders == null ? app : wrapProviders(app));
  await pumpScreenFrames(tester);
  return handle;
}

Future<void> pumpScreenFrames(WidgetTester tester, {int count = 10}) async {
  for (var i = 0; i < count; i++) {
    await tester.pump(const Duration(milliseconds: 50));
  }
}

/// Pumps real async I/O (such as CacheStore disk reads) and widget frames
/// until [condition] returns true.
Future<void> pumpUntilCondition(
  WidgetTester tester,
  bool Function() condition, {
  Duration timeout = const Duration(seconds: 5),
}) async {
  final deadline = DateTime.now().add(timeout);
  while (!condition() && DateTime.now().isBefore(deadline)) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 15)),
    );
    await tester.pump(const Duration(milliseconds: 20));
  }
  await tester.pump(const Duration(milliseconds: 50));
}

Future<void> pumpUntilFound(
  WidgetTester tester,
  Finder target, {
  Duration timeout = const Duration(seconds: 5),
}) => pumpUntilCondition(
  tester,
  () => target.evaluate().isNotEmpty,
  timeout: timeout,
);

void expectNoLayoutOrFrameworkErrors(WidgetTester tester) {
  final exception = tester.takeException();
  expect(exception, isNull, reason: 'Unexpected widget exception: $exception');
}

AppLocalizations screenL10n(WidgetTester tester) =>
    AppLocalizations.of(tester.element(find.byType(ShellPage)));

Finder findSingleTopNavbar() => find.byType(ShadcnAppBar);

/// Verifies the mobile shell invariant: a single top navbar with no Back
/// button, and Back navigation owned by the floating dock.
void expectSingleTopNavbarAndDockBack(
  WidgetTester tester, {
  bool expectDockBack = true,
}) {
  final topBar = findSingleTopNavbar();
  expect(topBar, findsOneWidget);
  expect(find.byType(AppBar), findsNothing);
  expect(find.byType(MobileSectionAppBar), findsNothing);

  for (final icon in const [
    Icons.arrow_back,
    Icons.arrow_back_ios,
    Icons.arrow_back_ios_new,
    Icons.chevron_left,
    AppIcons.back,
    LucideIcons.arrowLeft,
  ]) {
    expect(
      find.descendant(of: topBar, matching: find.byIcon(icon)),
      findsNothing,
      reason: 'Top navbar must not contain back icon $icon',
    );
  }

  final l10n = screenL10n(tester);
  expect(
    find.descendant(of: topBar, matching: find.byTooltip(l10n.navBack)),
    findsNothing,
    reason: 'Top navbar must not own Back navigation',
  );

  final dock = find.byType(PersistentShellDock);
  expect(dock, findsOneWidget);
  if (expectDockBack) {
    expect(
      find.descendant(
        of: dock,
        matching: find.byKey(const ValueKey('shell-dock-back')),
      ),
      findsOneWidget,
    );
  }
}

/// Scrolls [scrollable] until [target] is visible and verifies its bottom edge
/// clears the floating dock's top edge.
Future<void> expectReachableAboveFloatingDock(
  WidgetTester tester,
  Finder target, {
  Finder? scrollable,
}) async {
  final scrollFinder =
      scrollable ??
      find
          .byWidgetPredicate(
            (widget) =>
                widget is Scrollable &&
                (widget.axisDirection == AxisDirection.down ||
                    widget.axisDirection == AxisDirection.up),
          )
          .first;
  expect(scrollFinder, findsOneWidget);

  final position = tester.state<ScrollableState>(scrollFinder).position;
  for (var attempt = 0; attempt < 30; attempt++) {
    if (target.evaluate().isNotEmpty) {
      final dockTop = tester.getRect(find.byType(PersistentShellDock)).top;
      if (tester.getRect(target.last).bottom <= dockTop - 2) break;
    }
    final next = (position.pixels + 260).clamp(0.0, position.maxScrollExtent);
    if (next <= position.pixels &&
        position.pixels >= position.maxScrollExtent - 1) {
      break;
    }
    position.jumpTo(next);
    await tester.pump(const Duration(milliseconds: 50));
  }
  for (var settle = 0; settle < 5; settle++) {
    if (position.pixels >= position.maxScrollExtent) break;
    position.jumpTo(position.maxScrollExtent);
    await tester.pump(const Duration(milliseconds: 50));
  }
  await pumpScreenFrames(tester, count: 6);

  expect(target, findsWidgets);
  final dockRect = tester.getRect(find.byType(PersistentShellDock));
  final targetRect = tester.getRect(target.last);
  final topBarRect = tester.getRect(findSingleTopNavbar());

  expect(
    targetRect.top,
    greaterThanOrEqualTo(topBarRect.bottom - 1),
    reason: 'Scrolled target must stay below the top navbar',
  );
  expect(
    targetRect.bottom,
    lessThanOrEqualTo(dockRect.top + 1),
    reason:
        'Bottom scrolled content (${targetRect.bottom}) must clear the '
        'floating dock top (${dockRect.top})',
  );
}

/// Resizes a mounted route so each phone geometry exercises the same state.
Future<void> expectPhoneScreenMatrix(
  WidgetTester tester, {
  bool expectDockBack = true,
}) => expectPhoneViewportMatrix(
  tester,
  checkViewport: () =>
      expectSingleTopNavbarAndDockBack(tester, expectDockBack: expectDockBack),
);

/// Visits the six phone viewports with the current page or overlay mounted.
Future<void> expectPhoneViewportMatrix(
  WidgetTester tester, {
  required VoidCallback checkViewport,
}) async {
  final initialSize = tester.view.physicalSize;
  final initialScale = tester.platformDispatcher.textScaleFactor;
  try {
    for (final size in const [
      compactPhoneSize,
      Size(360, 780),
      standardPhoneSize,
    ]) {
      for (final scale in const [1.0, 1.3]) {
        tester.view.physicalSize = size;
        tester.platformDispatcher.textScaleFactorTestValue = scale;
        await pumpScreenFrames(tester);
        expect(
          tester.takeException(),
          isNull,
          reason: '${size.width.toInt()} px at ${scale}x text',
        );
        checkViewport();
      }
    }
  } finally {
    tester.view.physicalSize = initialSize;
    tester.platformDispatcher.textScaleFactorTestValue = initialScale;
    await pumpScreenFrames(tester);
  }
}

/// Taps a shell action in its regular slot or the compact top-bar menu.
Future<void> tapScreenShellAction(
  WidgetTester tester, {
  required String id,
  required String label,
}) async {
  final direct = find
      .byWidgetPredicate(
        (widget) =>
            widget.key == ValueKey('shell-action-button-$id') ||
            (widget is ShellDockActionButton && widget.action.id == id),
      )
      .hitTestable();
  if (direct.evaluate().isNotEmpty) {
    await tester.tap(direct);
  } else {
    await tester.tap(find.byKey(const ValueKey('shell-actions-overflow')));
    await pumpScreenFrames(tester);
    await tester.tap(find.text(label).hitTestable());
  }
  await pumpScreenFrames(tester);
}
