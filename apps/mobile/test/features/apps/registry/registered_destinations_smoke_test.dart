import 'dart:async';

import 'package:bloc_test/bloc_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/app_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/components/app_toast.dart';
import 'package:mobile/data/models/stored_auth_account.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/data/repositories/auth_repository.dart';
import 'package:mobile/data/repositories/settings_repository.dart';
import 'package:mobile/features/apps/cubit/app_tab_cubit.dart';
import 'package:mobile/features/apps/registry/app_registry.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/auth/view/login_page.dart';
import 'package:mobile/features/auth/widgets/auth_heading.dart';
import 'package:mobile/features/documents/view/document_detail_page.dart';
import 'package:mobile/features/education/cubit/education_access_cubit.dart';
import 'package:mobile/features/habits/cubit/habits_access_cubit.dart';
import 'package:mobile/features/inventory/cubit/inventory_access_cubit.dart';
import 'package:mobile/features/lumen/cubit/lumen_experiment_cubit.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_cubit.dart';
import 'package:mobile/features/lumen/data/lumen_store.dart';
import 'package:mobile/features/lumen/security/lumen_secret_store.dart';
import 'package:mobile/features/mastermind/access/mastermind_access_cubit.dart';
import 'package:mobile/features/mastermind/cubit/mastermind_snapshot_cubit.dart';
import 'package:mobile/features/mastermind/fleet_access/cubit/fleet_access_cubit.dart';
import 'package:mobile/features/mastermind/runtime/mastermind_runtime.dart';
import 'package:mobile/features/security/cubit/app_lock_cubit.dart';
import 'package:mobile/features/security/data/app_lock_settings_store.dart';
import 'package:mobile/features/security/data/local_auth_service.dart';
import 'package:mobile/features/security/view/app_lock_boundary.dart';
import 'package:mobile/features/security/view/app_lock_lifecycle.dart';
import 'package:mobile/features/settings/cubit/calendar_settings_cubit.dart';
import 'package:mobile/features/settings/cubit/finance_preferences_cubit.dart';
import 'package:mobile/features/settings/cubit/locale_cubit.dart';
import 'package:mobile/features/settings/cubit/theme_cubit.dart';
import 'package:mobile/features/settings/cubit/timezone_settings_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_mini_nav_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_state.dart';
import 'package:mobile/features/shell/cubit/shell_title_override_cubit.dart';
import 'package:mobile/features/shell/view/shell_page.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mocktail/mocktail.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart' as supa;

import '../../../helpers/mastermind_view_harness.dart';
import '../../../helpers/pump_app.dart';
import '../../lumen/lumen_test_fakes.dart';
import '../../mastermind/fleet_access/fleet_access_fakes.dart';

const _workspace = Workspace(id: 'smoke-workspace', name: 'Smoke workspace');

const _actor = supa.User(
  id: 'smoke-user',
  appMetadata: {},
  userMetadata: {},
  aud: 'authenticated',
  createdAt: '2026-01-01T00:00:00Z',
);

class _AuthRepository extends Mock implements AuthRepository {}

class _LockStore extends Mock implements AppLockSettingsStore {}

class _Credential extends Mock implements LocalAuthService {}

AuthCubit _signedInAccount() {
  final repo = _AuthRepository();
  when(repo.getCurrentUserSync).thenReturn(_actor);
  when(repo.checkMfaRequired).thenReturn(false);
  when(repo.onAuthStateChange).thenAnswer((_) => const Stream.empty());
  when(repo.getStoredAccounts).thenAnswer((_) async => <StoredAuthAccount>[]);
  when(repo.refreshSession).thenAnswer((_) async {});
  final auth = AuthCubit(authRepository: repo);
  return auth..setAddAccountFlow(enabled: true);
}

class _Auth extends MockCubit<AuthState> implements AuthCubit {}

class _Workspace extends MockCubit<WorkspaceState> implements WorkspaceCubit {}

class _Habits extends MockCubit<HabitsAccessState>
    implements HabitsAccessCubit {}

class _Education extends MockCubit<EducationAccessState>
    implements EducationAccessCubit {}

class _Inventory extends MockCubit<InventoryAccessState>
    implements InventoryAccessCubit {}

class _Profile extends MockCubit<ShellProfileState>
    implements ShellProfileCubit {}

class _Timezone extends MockCubit<TimezoneSettingsState>
    implements TimezoneSettingsCubit {}

class _Lock extends MockCubit<AppLockState> implements AppLockCubit {}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUpAll(() async {
    for (final font in {
      'Roboto': 'assets/fonts/NotoSans.ttf',
      'NotoSans': 'assets/fonts/NotoSans.ttf',
      'MaterialIcons': 'fonts/MaterialIcons-Regular.otf',
      'packages/shadcn_flutter/LucideIcons':
          'packages/shadcn_flutter/lib/icons/LucideIcons.ttf',
    }.entries) {
      await (FontLoader(font.key)..addFont(rootBundle.load(font.value))).load();
    }
    SharedPreferences.setMockInitialValues({});
    await supa.Supabase.initialize(
      url: 'https://example.supabase.co',
      publishableKey: 'test-anon-key',
      authOptions: const supa.FlutterAuthClientOptions(autoRefreshToken: false),
    );
  });

  for (final (hidden, destination) in [
    (<String>[], Routes.documentDetailPath('synthetic-doc')),
    (['documents'], Routes.notes),
    (['notes', 'documents'], Routes.apps),
  ]) {
    testWidgets(
      'document detail deep link honors workspace visibility $hidden',
      (tester) async {
        final harness = _DestinationHarness(
          Routes.documentDetailPath('synthetic-doc'),
          hasWorkspace: true,
          hiddenModuleIds: hidden,
        );
        addTearDown(() async {
          await tester.pumpWidget(const SizedBox.shrink());
          await harness.dispose();
        });
        await tester.pumpWidget(harness.build());
        await tester.pumpAndSettle();
        expect(
          harness.router.routerDelegate.currentConfiguration.uri.path,
          destination,
        );
        expect(
          find.byType(DocumentDetailPage),
          hidden.isEmpty ? findsOneWidget : findsNothing,
        );
      },
    );
  }

  for (final cancel in [true, false]) {
    testWidgets(
      cancel
          ? 'Add Account cancel hides production Home and toasts'
          : 'a protected platform deep link from Add Account stays locked',
      (tester) async {
        await tester.setAppLifecycle(AppLifecycleState.resumed);
        const shellBack = MethodChannel('mobile/shell_back');
        final messenger = tester.binding.defaultBinaryMessenger
          ..setMockMethodCallHandler(shellBack, (_) async => null);
        addTearDown(() => messenger.setMockMethodCallHandler(shellBack, null));
        tester.view
          ..devicePixelRatio = 1
          ..physicalSize = const Size(390, 844);
        addTearDown(() {
          tester.view.resetPhysicalSize();
          tester.view.resetDevicePixelRatio();
        });
        final store = _LockStore();
        when(store.isEnabled).thenAnswer((_) async => true);
        when(store.readDelay).thenAnswer((_) async => AppLockDelay.immediately);
        final prompt = Completer<bool>();
        final credential = _Credential();
        when(
          () => credential.authenticate(reason: any(named: 'reason')),
        ).thenAnswer((_) => prompt.future);
        final lock = AppLockCubit(
          localAuthService: credential,
          settingsStore: store,
        );
        await lock.load();
        final lifecycle = AppLockLifecycle(
          lock: lock,
          accountIdentity: () => 'test-account',
          onSuspend: (_) {},
          refresh: () {},
        );
        final harness = _DestinationHarness(
          Routes.addAccount,
          hasWorkspace: true,
          realAuth: _signedInAccount(),
          realLock: lock,
        );
        addTearDown(() async {
          await tester.pumpWidget(const SizedBox.shrink());
          lifecycle.dispose();
          await harness.dispose();
        });
        await harness.mastermind.setAccess(TestAccess.enabled);
        await tester.pumpWidget(harness.build(protectNavigator: true));
        await tester.pump();
        expect(find.byType(LoginPage), findsOneWidget);

        final loginContext = tester.element(find.byType(LoginPage));
        tester.showLegacyToast(
          loginContext,
          const Text('Private workspace toast'),
        );
        final accountNotice = showAppToast(
          loginContext,
          message: 'Private account notice',
        );
        await tester.pump(const Duration(milliseconds: 300));
        expect(find.text('Private workspace toast'), findsOneWidget);
        expect(find.text('Private account notice'), findsOneWidget);

        await tester.setAppLifecycle(AppLifecycleState.inactive);
        await tester.setAppLifecycle(AppLifecycleState.paused);
        await tester.setAppLifecycle(AppLifecycleState.resumed);
        await tester.pump();
        expect(lock.state.locked, isTrue);
        expect(find.byType(LoginPage), findsOneWidget);
        expect(find.text('Private workspace toast'), findsNothing);
        expect(find.text('Private account notice'), findsNothing);
        expect(accountNotice.isOpen, isFalse);
        tester.showLegacyToast(
          tester.element(find.byType(LoginPage)),
          const Text('Late workspace toast'),
        );
        final lateNotice = showAppToast(
          tester.element(find.byType(LoginPage)),
          message: 'Late account notice',
        );
        await tester.pump(const Duration(milliseconds: 300));
        expect(find.text('Late workspace toast'), findsNothing);
        expect(find.text('Late account notice'), findsNothing);
        expect(lateNotice.isOpen, isFalse);

        final destination = cancel ? Routes.home : Routes.apps;
        if (cancel) {
          await tester.tap(find.byType(AuthBackButton));
        } else {
          await tester.binding.defaultBinaryMessenger.handlePlatformMessage(
            SystemChannels.navigation.name,
            SystemChannels.navigation.codec.encodeMethodCall(
              MethodCall('pushRouteInformation', {'location': destination}),
            ),
            null,
          );
        }
        await tester.pump();
        expect(
          harness.router.routeInformationProvider.value.uri.path,
          destination,
        );
        if (cancel) expect(harness.auth.state.isAddAccountFlow, isFalse);
        expect(find.byType(ShellPage), findsNothing);
        expect(find.text('Private workspace toast'), findsNothing);
        expect(
          find.byKey(const ValueKey('app-lock-unlock-button')),
          findsOneWidget,
        );

        await tester.tap(find.byKey(const ValueKey('app-lock-unlock-button')));
        prompt.complete(true);
        await tester.pump();
        await tester.pump();
        expect(find.byType(ShellPage), findsOneWidget);
        expect(find.text('Private workspace toast'), findsNothing);
        expect(find.text('Late workspace toast'), findsNothing);
        expect(find.text('Private account notice'), findsNothing);
        expect(find.text('Late account notice'), findsNothing);
        await tester.pump(const Duration(seconds: 6));
        await tester.pumpWidget(const SizedBox.shrink());
      },
    );
  }

  final destinations = <String>{
    for (final module in AppRegistry.allModules) ...[
      module.route,
      for (final item in module.miniAppNavItems)
        // Threads replaces Work only behind a flag; with it off the route
        // redirects to Work by design. threads_flag_test.dart builds it.
        if (item.id != 'mastermind_threads') item.route,
    ],
  }.toList()..sort();

  group('Fleet access dock', () {
    // Product rule: apps/docs/platform/features/fleet-access.mdx#mastermind-mobile
    Future<_DestinationHarness> open(
      WidgetTester tester, {
      required TestAccess mastermind,
    }) async {
      SharedPreferences.setMockInitialValues({});
      tester.view
        ..devicePixelRatio = 1
        ..physicalSize = const Size(390, 844);
      addTearDown(tester.view.reset);
      final harness = _DestinationHarness(
        Routes.mastermindFleetAccess,
        hasWorkspace: true,
      );
      addTearDown(() async {
        await tester.pumpWidget(const SizedBox.shrink());
        await tester.pump();
        await harness.dispose();
      });
      await harness.mastermind.setAccess(mastermind);
      await tester.pumpWidget(harness.build());
      for (var frame = 0; frame < 12; frame++) {
        await tester.pump(const Duration(milliseconds: 50));
      }
      return harness;
    }

    testWidgets('a grantee gets Back and no Mastermind tabs', (tester) async {
      final harness = await open(tester, mastermind: TestAccess.disabled);
      expect(
        harness.router.routeInformationProvider.value.uri.path,
        Routes.mastermindFleetAccess,
      );
      expect(find.text('Release train'), findsOneWidget);
      for (final tab in ['Today', 'Inbox', 'Projects', 'Ship', 'Usage']) {
        expect(find.bySemanticsLabel(tab), findsNothing, reason: tab);
      }
      expect(find.bySemanticsLabel('Back'), findsWidgets);

      // Back falls back to the Apps hub: the owner-only Today redirects there.
      await tester.tap(find.bySemanticsLabel('Back').last);
      for (var frame = 0; frame < 12; frame++) {
        await tester.pump(const Duration(milliseconds: 50));
      }
      expect(
        harness.router.routeInformationProvider.value.uri.path,
        Routes.apps,
      );
    });

    testWidgets('the owner keeps the Mastermind tabs', (tester) async {
      await open(tester, mastermind: TestAccess.enabled);
      expect(find.text('Release train'), findsOneWidget);
      for (final tab in ['Today', 'Inbox', 'Projects', 'Ship', 'Usage']) {
        expect(find.bySemanticsLabel(tab), findsWidgets, reason: tab);
      }
    });
  });

  for (final size in [const Size(390, 844), const Size(1024, 1366)]) {
    for (final hasWorkspace in [false, true]) {
      for (final destination in destinations) {
        testWidgets('registered destination $destination builds at $size '
            '(workspace: $hasWorkspace)', (tester) async {
          final errors = <FlutterErrorDetails>[];
          final originalOnError = FlutterError.onError;
          FlutterError.onError = (details) {
            errors.add(details);
            originalOnError?.call(details);
          };
          addTearDown(() => FlutterError.onError = originalOnError);
          SharedPreferences.setMockInitialValues({});
          tester.view
            ..devicePixelRatio = 1
            ..physicalSize = size;
          addTearDown(() {
            tester.view.resetPhysicalSize();
            tester.view.resetDevicePixelRatio();
          });
          tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
            const MethodChannel('mobile/shell_back'),
            (_) async => null,
          );
          addTearDown(() {
            tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
              const MethodChannel('mobile/shell_back'),
              null,
            );
          });

          final harness = _DestinationHarness(
            destination,
            hasWorkspace: hasWorkspace,
          );
          addTearDown(() async {
            await tester.pumpWidget(const SizedBox.shrink());
            await tester.pump();
            await harness.dispose();
          });
          await harness.mastermind.setAccess(TestAccess.enabled);
          await tester.pumpWidget(harness.build());
          for (var frame = 0; frame < 12; frame++) {
            await tester.pump(const Duration(milliseconds: 50));
            expect(
              tester.takeException(),
              isNull,
              reason: [
                '$destination frame $frame at $size',
                for (final details in errors) ...[
                  details.toString(),
                  details.stack?.toString() ?? '(Flutter supplied no stack)',
                ],
              ].join('\n'),
            );
          }
          expect(
            harness.router.routeInformationProvider.value.uri.path,
            destination,
            reason: 'A redirect must not substitute a different screen.',
          );
          expect(find.byType(ShellPage), findsOneWidget);
          expect(find.byType(ErrorWidget), findsNothing);
        });
      }
    }
  }
}

// The production router, registry builders, shell, themes, and page-owned
// providers run unchanged. Covers workspace-loading and a selected shared
// workspace without a backend session. Loaded-data branches still need feature
// fixtures; no network identity or native plugin session is established here.
class _DestinationHarness {
  _DestinationHarness(
    String destination, {
    required bool hasWorkspace,
    List<String> hiddenModuleIds = const [],
    AuthCubit? realAuth,
    AppLockCubit? realLock,
  }) : auth = realAuth ?? _Auth(),
       lock = realLock ?? _Lock() {
    if (auth case final _Auth mocked) {
      whenListen(
        mocked,
        const Stream<AuthState>.empty(),
        initialState: const AuthState.authenticated(_actor),
      );
    }
    whenListen(
      workspace,
      const Stream<WorkspaceState>.empty(),
      initialState: hasWorkspace
          ? WorkspaceState(
              status: WorkspaceStatus.loaded,
              currentWorkspace: _workspace,
              workspaces: const [_workspace],
              hiddenModuleIds: hiddenModuleIds,
            )
          : const WorkspaceState(),
    );
    whenListen(
      habits,
      const Stream<HabitsAccessState>.empty(),
      initialState: const HabitsAccessState(
        status: HabitsAccessStatus.loaded,
        enabled: true,
      ),
    );
    whenListen(
      education,
      const Stream<EducationAccessState>.empty(),
      initialState: const EducationAccessState(
        status: EducationAccessStatus.loaded,
        enabled: true,
      ),
    );
    whenListen(
      inventory,
      const Stream<InventoryAccessState>.empty(),
      initialState: const InventoryAccessState(
        status: InventoryAccessStatus.loaded,
        enabled: true,
      ),
    );
    whenListen(
      profile,
      const Stream<ShellProfileState>.empty(),
      initialState: const ShellProfileState(),
    );
    whenListen(
      timezone,
      const Stream<TimezoneSettingsState>.empty(),
      initialState: const TimezoneSettingsState(
        personal: 'UTC',
        loading: false,
        resolved: true,
      ),
    );
    if (lock case final _Lock mocked) {
      whenListen(
        mocked,
        const Stream<AppLockState>.empty(),
        initialState: const AppLockState(hasLoaded: true),
      );
    }
    router = createAppRouter(
      auth,
      workspace,
      habits,
      education,
      inventory,
      apps,
      mastermindAccessCubit: mastermind.access,
      fleetAccessCubit: fleet,
      lumenExperimentCubit: lumenExperiment,
      initialLocation: destination,
    );
  }

  // A live Fleet grant, so the Fleet route builds rather than redirects.
  final fleet = FleetAccessCubit(source: FakeFleetAccessSource());
  final lumenExperiment = LumenExperimentCubit(
    initialEnabled: true,
    initiallyLoaded: true,
  );
  final lumenWorkspace = LumenWorkspaceCubit(
    storeOpener: LumenStore.inMemory,
    secretStore: LumenSecretStore(storage: InMemorySecureStorage()),
  );

  final AuthCubit auth;
  final workspace = _Workspace();
  final habits = _Habits();
  final education = _Education();
  final inventory = _Inventory();
  final profile = _Profile();
  final timezone = _Timezone();
  final AppLockCubit lock;
  // Real cubits over a fake hub: Mastermind is gated on a loaded access check.
  final mastermind = MastermindViewHarness();
  final settings = SettingsRepository();
  late final apps = AppTabCubit(settingsRepository: settings);
  late final finance = FinancePreferencesCubit(settingsRepository: settings);
  late final locale = LocaleCubit(settingsRepository: settings);
  late final theme = ThemeCubit(settingsRepository: settings);
  final calendar = CalendarSettingsCubit();
  final chrome = ShellChromeActionsCubit();
  final miniNav = ShellMiniNavCubit();
  final title = ShellTitleOverrideCubit();
  late final GoRouter router;

  Widget build({bool protectNavigator = false}) => MultiBlocProvider(
    providers: [
      BlocProvider<AuthCubit>.value(value: auth),
      BlocProvider<WorkspaceCubit>.value(value: workspace),
      BlocProvider<HabitsAccessCubit>.value(value: habits),
      BlocProvider<EducationAccessCubit>.value(value: education),
      BlocProvider<InventoryAccessCubit>.value(value: inventory),
      BlocProvider<ShellProfileCubit>.value(value: profile),
      BlocProvider<TimezoneSettingsCubit>.value(value: timezone),
      BlocProvider<AppLockCubit>.value(value: lock),
      BlocProvider<MastermindAccessCubit>.value(value: mastermind.access),
      BlocProvider<FleetAccessCubit>.value(value: fleet),
      BlocProvider<LumenExperimentCubit>.value(value: lumenExperiment),
      BlocProvider<LumenWorkspaceCubit>.value(value: lumenWorkspace),
      BlocProvider<MastermindSnapshotCubit>.value(value: mastermind.snapshot),
      RepositoryProvider<MastermindRuntime>.value(value: mastermind.runtime),
      BlocProvider.value(value: apps),
      BlocProvider.value(value: finance),
      BlocProvider.value(value: locale),
      BlocProvider.value(value: theme),
      BlocProvider.value(value: calendar),
      BlocProvider.value(value: chrome),
      BlocProvider.value(value: miniNav),
      BlocProvider.value(value: title),
    ],
    child: shellTestApp(
      router: router,
      navigatorBoundary: protectNavigator
          ? (child) => AppLockBoundary.router(
              router: router,
              accountIdentity: auth.state.user?.id,
              child: child,
            )
          : null,
    ),
  );

  Future<void> dispose() async {
    router.dispose();
    await Future.wait([
      auth.close(),
      workspace.close(),
      habits.close(),
      education.close(),
      inventory.close(),
      profile.close(),
      timezone.close(),
      lock.close(),
      mastermind.dispose(),
      fleet.close(),
      lumenExperiment.close(),
      lumenWorkspace.close(),
      apps.close(),
      finance.close(),
      locale.close(),
      theme.close(),
      calendar.close(),
      chrome.close(),
      miniNav.close(),
      title.close(),
    ]);
  }
}
