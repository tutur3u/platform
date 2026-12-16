import 'dart:async';

import 'package:app_links/app_links.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart'
    hide NavigationBar, NavigationBarTheme, ThemeData, ThemeMode;
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/app/view/app_appearance.dart';
import 'package:mobile/app/view/auth_session_boundary.dart';
import 'package:mobile/core/cache/cache_store.dart';
import 'package:mobile/core/cache/cache_warmup_coordinator.dart';
import 'package:mobile/core/cache/offline_download_manifest.dart';
import 'package:mobile/core/cache/offline_preparation_coordinator.dart';
import 'package:mobile/core/config/api_config.dart';
import 'package:mobile/core/config/app_flavor.dart';
import 'package:mobile/core/config/consent_gate.dart';
import 'package:mobile/core/feature_flags/mobile_flags.dart';
import 'package:mobile/core/observability/mobile_diagnostics.dart';
import 'package:mobile/core/observability/telemetry_preference.dart';
import 'package:mobile/core/platform/watch_companion_service.dart';
import 'package:mobile/core/router/app_router.dart';
import 'package:mobile/core/router/deep_link_launcher.dart';
import 'package:mobile/core/router/deep_links.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/startup/optional_startup.dart';
import 'package:mobile/core/startup/startup_state.dart';
import 'package:mobile/core/sync/smart_sync_runtime.dart';
import 'package:mobile/core/theme/appearance/appearance_settings.dart';
import 'package:mobile/core/theme/appearance/appearance_theme.dart';
import 'package:mobile/core/ui/components/app_alert.dart';
import 'package:mobile/core/widgets/dismiss_keyboard_on_pointer_down.dart';
import 'package:mobile/core/widgets/shadcn_localizations_fallback.dart';
import 'package:mobile/core/widgets/shadcn_material_bridge.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/data/repositories/auth_repository.dart';
import 'package:mobile/data/repositories/calendar_repository.dart';
import 'package:mobile/data/repositories/cms_access_repository.dart';
import 'package:mobile/data/repositories/documents_offline_preparation.dart';
import 'package:mobile/data/repositories/drive_offline_preparation.dart';
import 'package:mobile/data/repositories/education_access_repository.dart';
import 'package:mobile/data/repositories/finance_repository.dart';
import 'package:mobile/data/repositories/habit_tracker_repository.dart';
import 'package:mobile/data/repositories/habits_access_repository.dart';
import 'package:mobile/data/repositories/habits_offline_preparation.dart';
import 'package:mobile/data/repositories/inventory_access_repository.dart';
import 'package:mobile/data/repositories/inventory_repository.dart';
import 'package:mobile/data/repositories/profile_repository.dart';
import 'package:mobile/data/repositories/settings_repository.dart';
import 'package:mobile/data/repositories/task_repository.dart';
import 'package:mobile/data/repositories/time_tracker_offline_preparation.dart';
import 'package:mobile/data/repositories/time_tracker_repository.dart';
import 'package:mobile/data/repositories/version_check_repository.dart';
import 'package:mobile/data/repositories/workspace_permissions_repository.dart';
import 'package:mobile/data/repositories/workspace_repository.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/app_version/cubit/app_version_cubit.dart';
import 'package:mobile/features/app_version/view/app_version_gate.dart';
import 'package:mobile/features/apps/cubit/app_tab_cubit.dart';
import 'package:mobile/features/assistant/bridge/app_assistant_client_action_bridge.dart';
import 'package:mobile/features/assistant/bridge/assistant_client_actions.dart';
import 'package:mobile/features/assistant/consent/mira_ai_consent_controller.dart';
import 'package:mobile/features/assistant/data/assistant_repository.dart';
import 'package:mobile/features/assistant/data/mira_offline_preparation.dart';
import 'package:mobile/features/audience_mode/audience_mode.dart';
import 'package:mobile/features/audience_mode/audience_mode_cubit.dart';
import 'package:mobile/features/audience_mode/audience_mode_repository.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/calendar/cubit/calendar_cubit.dart';
import 'package:mobile/features/chat/data/chat_offline_preparation.dart';
import 'package:mobile/features/classes/data/classes_today_repository.dart';
import 'package:mobile/features/cms/cubit/cms_access_cubit.dart';
import 'package:mobile/features/command_palette/command_palette_host.dart';
import 'package:mobile/features/dashboard/home_offline_preparation.dart';
import 'package:mobile/features/desktop_update/desktop_uri_receipt.dart';
import 'package:mobile/features/education/cubit/education_access_cubit.dart';
import 'package:mobile/features/finance/cubit/finance_cubit.dart';
import 'package:mobile/features/habits/cubit/habits_access_cubit.dart';
import 'package:mobile/features/habits/cubit/habits_cubit.dart';
import 'package:mobile/features/inventory/cubit/inventory_access_cubit.dart';
import 'package:mobile/features/lumen/cubit/lumen_experiment_cubit.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_cubit.dart';
import 'package:mobile/features/mail/data/mail_offline_preparation.dart';
import 'package:mobile/features/mastermind/privacy/mastermind_privacy_shield.dart';
import 'package:mobile/features/mastermind/runtime/mastermind_auth_reset.dart';
import 'package:mobile/features/mastermind/runtime/mastermind_offline_preparation.dart';
import 'package:mobile/features/mastermind/runtime/mastermind_push_signals.dart';
import 'package:mobile/features/mastermind/runtime/mastermind_runtime.dart';
import 'package:mobile/features/notes/notes_offline_preparation.dart';
import 'package:mobile/features/notifications/data/archive_opened_notification.dart';
import 'package:mobile/features/notifications/push/push_notification_service.dart';
import 'package:mobile/features/notifications/push/push_workspace_navigation.dart';
import 'package:mobile/features/profile/cubit/profile_cubit.dart';
import 'package:mobile/features/reminders/reminder_service.dart';
import 'package:mobile/features/security/cubit/app_lock_cubit.dart';
import 'package:mobile/features/security/data/app_lock_settings_store.dart';
import 'package:mobile/features/security/data/local_auth_service.dart';
import 'package:mobile/features/security/mfa_approval/view/mfa_approval_listener.dart';
import 'package:mobile/features/security/view/app_lock_boundary.dart';
import 'package:mobile/features/security/view/app_lock_lifecycle.dart';
import 'package:mobile/features/settings/cubit/calendar_settings_cubit.dart';
import 'package:mobile/features/settings/cubit/finance_preferences_cubit.dart';
import 'package:mobile/features/settings/cubit/locale_cubit.dart';
import 'package:mobile/features/settings/cubit/locale_state.dart';
import 'package:mobile/features/settings/cubit/theme_cubit.dart';
import 'package:mobile/features/settings/cubit/theme_state.dart';
import 'package:mobile/features/settings/data/account_appearance_repository.dart';
import 'package:mobile/features/settings/view/calendar_timezone_scope.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_mini_nav_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_title_override_cubit.dart';
import 'package:mobile/features/task_portfolio/cubit/task_portfolio_cubit.dart';
import 'package:mobile/features/tasks/cubit/task_list_cubit.dart';
import 'package:mobile/features/tasks/utils/task_board_navigation.dart';
import 'package:mobile/features/tasks_boards/cubit/task_boards_cubit.dart';
import 'package:mobile/features/tasks_estimates/cubit/task_estimates_cubit.dart';
import 'package:mobile/features/tasks_estimates/cubit/task_labels_cubit.dart';
import 'package:mobile/features/time_tracker/cubit/time_tracker_cubit.dart';
import 'package:mobile/features/time_tracker/cubit/time_tracker_requests_cubit.dart';
import 'package:mobile/features/time_tracker/pomodoro/pomodoro_controller.dart';
import 'package:mobile/features/time_tracker/pomodoro/pomodoro_state.dart';
import 'package:mobile/features/time_tracker/utils/history_period.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mobile/features/workspace/workspace_presentation.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

part 'app_push_navigation.dart';
part 'app_inventory_warmup.dart';
part 'app_offline_preparation.dart';
part 'app_workspace_access.dart';
part 'app_watch_companion.dart';

class App extends StatefulWidget {
  const App({
    required this.appFlavor,
    this.initialRoute,
    this.initialThemeMode = shad.ThemeMode.system,
    this.initialAppearance = const AppearanceSettings(),
    super.key,
  });

  final AppFlavor appFlavor;

  /// Shell route to start on (loaded from SharedPreferences in bootstrap).
  final String? initialRoute;
  final shad.ThemeMode initialThemeMode;

  /// Appearance customisation loaded in bootstrap to avoid a theme flash.
  final AppearanceSettings initialAppearance;

  @override
  State<App> createState() => _AppState();
}

class _AppState extends State<App> {
  final _mobileFlags = MobileFlags();
  StreamSubscription<MobileFlagsState>? _chatOfflineFlags;
  late final AuthRepository _authRepo;
  late final WorkspaceRepository _workspaceRepo;
  late final SettingsRepository _settingsRepo;
  late final VersionCheckRepository _versionCheckRepository;
  late final TaskRepository _taskRepository;
  late final CalendarRepository _calendarRepository;
  late final EducationAccessRepository _educationAccessRepository;
  late final FinanceRepository _financeRepository;
  late final HabitsAccessRepository _habitsAccessRepository;
  late final InventoryAccessRepository _inventoryAccessRepository;
  late final InventoryRepository _inventoryRepository;
  late final TimeTrackerRepository _timeTrackerRepository;
  late final ProfileRepository _profileRepository;
  late final AssistantRepository _assistantRepository;
  late final AuthCubit _authCubit;
  late final AppVersionCubit _appVersionCubit;
  late final WorkspaceCubit _workspaceCubit;
  late final LocaleCubit _localeCubit;
  late final AppAppearance _appearance;
  late final void Function() _unregisterAssistantActions;
  late final CalendarSettingsCubit _calendarSettingsCubit;
  late final FinancePreferencesCubit _financePreferencesCubit;
  late final AppLockCubit _appLockCubit;
  late final HabitsAccessCubit _habitsAccessCubit;
  late final EducationAccessCubit _educationAccessCubit;
  late final MastermindRuntime _mastermind;
  late final AudienceModeCubit _audienceModeCubit;
  late final InventoryAccessCubit _inventoryAccessCubit;
  late final CmsAccessCubit _cmsAccessCubit;
  late final LumenExperimentCubit _lumenExperimentCubit;
  late final LumenWorkspaceCubit _lumenWorkspaceCubit;
  late final AppTabCubit _appTabCubit;
  late final ShellChromeActionsCubit _shellChromeActionsCubit;
  late final ShellMiniNavCubit _shellMiniNavCubit;
  late final ShellProfileCubit _shellProfileCubit;
  late final ShellTitleOverrideCubit _shellTitleOverrideCubit;
  late final PomodoroController _pomodoroController;
  late final AppLinks _appLinks;
  late final GoRouter _router;
  late final AppLockLifecycle _appLockLifecycle;
  late final WatchCompanionService _watchCompanion;
  late final VoidCallback _unbindSmartSync;
  StreamSubscription<Uri>? _appLinkSubscription;
  StreamSubscription<MobileFlagsState>? _timeTrackerOfflineFlags;
  StreamSubscription<MobileFlagsState>? _habitsOfflineFlags;
  MobileDeepLink? _pendingDeepLink;

  @override
  void initState() {
    super.initState();
    _authRepo = AuthRepository();
    _workspaceRepo = WorkspaceRepository();
    _settingsRepo = SettingsRepository();
    _versionCheckRepository = VersionCheckRepository();
    _taskRepository = TaskRepository();
    _calendarRepository = CalendarRepository();
    _educationAccessRepository = EducationAccessRepository();
    _financeRepository = FinanceRepository();
    _inventoryRepository = InventoryRepository();
    _habitsAccessRepository = HabitsAccessRepository();
    _inventoryAccessRepository = InventoryAccessRepository();
    _timeTrackerRepository = TimeTrackerRepository();
    _profileRepository = ProfileRepository(
      ownsApiClient: true,
      ownsHttpClient: true,
    );
    _assistantRepository = AssistantRepository(
      offlineReadEnabled: () =>
          _mobileFlags.enabled(MobileFlag.offlineReadMira),
    );
    PushNotificationService.instance.configure(
      appFlavor: widget.appFlavor,
      settingsRepository: _settingsRepo,
      onOpen: _handlePushNavigation,
    );
    // Local-notification, FCM and token setup is not needed to paint; it runs
    // once the first frame is out. Sign-in changes still start sessions now.
    scheduleOptionalStartup(_startPushAfterFirstFrame);
    _authCubit = AuthCubit(
      authRepository: _authRepo,
      onBeforeSignOut: _stopAccountServices,
      onAbortedSwitch: _restoreCurrentAccountServices,
    );
    _appVersionCubit = AppVersionCubit(
      versionCheckRepository: _versionCheckRepository,
      settingsRepository: _settingsRepo,
    );
    _workspaceCubit = WorkspaceCubit(workspaceRepository: _workspaceRepo);
    _localeCubit = LocaleCubit(settingsRepository: _settingsRepo);
    _appearance = AppAppearance(
      ThemeCubit(
        settingsRepository: _settingsRepo,
        accountAppearanceRepository: AccountAppearanceRepository(),
        initialThemeMode: widget.initialThemeMode,
        initialAppearance: widget.initialAppearance,
      ),
    )..bindAccount(AppAppearance.accountId(_authCubit.state));
    _calendarSettingsCubit = CalendarSettingsCubit();
    _financePreferencesCubit = FinancePreferencesCubit(
      settingsRepository: _settingsRepo,
    );
    _appLockCubit = AppLockCubit(
      localAuthService: DeviceLocalAuthService(),
      settingsStore: SecureStorageAppLockSettingsStore(),
    );
    _habitsAccessCubit = HabitsAccessCubit(repository: _habitsAccessRepository);
    _educationAccessCubit = EducationAccessCubit(
      repository: _educationAccessRepository,
    );
    _audienceModeCubit = AudienceModeCubit(
      repository: AudienceModeRepository(),
    );
    _inventoryAccessCubit = InventoryAccessCubit(
      repository: _inventoryAccessRepository,
    );
    _cmsAccessCubit = CmsAccessCubit(repository: CmsAccessRepository());
    _lumenExperimentCubit = LumenExperimentCubit();
    _lumenWorkspaceCubit = LumenWorkspaceCubit();
    unawaited(_lumenExperimentCubit.load());
    _mastermind = MastermindRuntime.create(
      userId: () => _authCubit.state.user?.id,
      isPersonalWorkspace: (wsId) => [
        ?_workspaceCubit.state.currentWorkspace,
        ..._workspaceCubit.state.workspaces,
      ].any((workspace) => workspace.id == wsId && workspace.personal),
      mastermindPushes: mastermindPushSignals(PushNotificationService.instance),
    );
    _appTabCubit = AppTabCubit(settingsRepository: _settingsRepo);
    _shellChromeActionsCubit = ShellChromeActionsCubit();
    _shellMiniNavCubit = ShellMiniNavCubit();
    _shellProfileCubit = ShellProfileCubit(
      profileRepository: _profileRepository,
    );
    _shellTitleOverrideCubit = ShellTitleOverrideCubit();
    _pomodoroController = PomodoroController(
      repository: _timeTrackerRepository,
      loadSettings: _timeTrackerRepository.loadPomodoroSettings,
      notificationCopy: _pomodoroNotificationCopy,
    );
    _appLinks = AppLinks();
    _watchCompanion = WatchCompanionService()..attach();
    _registerAppLockLifecycle();
    _registerWarmupTasks();
    _registerOfflinePreparation();
    unawaited(_appTabCubit.loadLastApp());
    _router = createAppRouter(
      _authCubit,
      _workspaceCubit,
      _habitsAccessCubit,
      _educationAccessCubit,
      _inventoryAccessCubit,
      _appTabCubit,
      mastermindAccessCubit: _mastermind.access,
      fleetAccessCubit: _mastermind.fleetAccess,
      cmsAccessCubit: _cmsAccessCubit,
      lumenExperimentCubit: _lumenExperimentCubit,
      initialLocation: widget.initialRoute,
      telemetryConsent: consentGate.isEligible(widget.appFlavor)
          ? TelemetryPreference.instance
          : null,
      onboardingGate: OnboardingGate.instance,
    );
    _unregisterAssistantActions = AssistantClientActions.register(
      AppAssistantClientActionBridge(
        go: _router.go,
        setTheme: (theme, isCurrent) => _appearance.theme.setThemeMode(
          ThemeCubit.parseThemeMode(theme),
          isCurrent: isCurrent,
        ),
        currentWorkspaceId: () => _workspaceCubit.state.currentWorkspace?.id,
        currentActorId: () => _authCubit.state.user?.id,
      ),
    );
    _initializeDeepLinks();
    unawaited(_localeCubit.loadLocale());
    unawaited(_calendarSettingsCubit.loadUserPreference());
    unawaited(_financePreferencesCubit.load());
    unawaited(
      _appLockCubit.load(
        lockIfEnabled: _authCubit.state.status == AuthStatus.authenticated,
      ),
    );
    unawaited(_appVersionCubit.checkVersion());
    // BlocListener misses initial auth; load synchronously resolved workspaces.
    if (_authCubit.state.status == AuthStatus.authenticated) {
      unawaited(_pomodoroController.restore(_authCubit.state.user!.id));
      _shellProfileCubit.primeFromAuthenticatedUser(_authCubit.state.user!);
      unawaited(
        _shellProfileCubit.loadFromAuthenticatedUser(_authCubit.state.user!),
      );
      unawaited(_loadWorkspacesWithReminders());
    }
    _bindAudienceMode();
  }

  String? _pushSessionUserId;

  Future<void> _startPushSession(String userId) {
    _pushSessionUserId = userId;
    return PushNotificationService.instance.startSession(userId);
  }

  /// Initializes push, and starts the session if still signed in.
  ///
  /// Reads auth when it runs, so a sign-out or account switch before the first
  /// frame never registers a stale token.
  Future<void> _startPushAfterFirstFrame() async {
    if (!mounted) return;
    await startPushForCurrentAccount(
      currentUserId: () => AppAppearance.accountId(_authCubit.state),
      initialize: PushNotificationService.instance.initialize,
      startSession: _startPushSession,
      sessionAlreadyStarted: (id) => _pushSessionUserId == id,
    );
  }

  /// The mode belongs to one account in one workspace.
  void _bindAudienceMode() {
    final auth = _authCubit.state;
    unawaited(
      _audienceModeCubit.bind(
        userId: auth.status == AuthStatus.authenticated ? auth.user?.id : null,
        wsId: _workspaceCubit.state.currentWorkspace?.id,
      ),
    );
  }

  void _initializeDeepLinks() {
    unawaited(_handleInitialDeepLink());
    _appLinkSubscription = _appLinks.uriLinkStream.listen(
      (uri) => unawaited(_handleDeepLinkUri(uri)),
      onError: (Object error, StackTrace stackTrace) {
        if (kDebugMode) {
          debugPrint('Failed to receive app link: $error');
        }
      },
    );
  }

  Future<void> _handleInitialDeepLink() async {
    try {
      final uri = await _appLinks.getInitialLink();
      if (uri != null) await _handleDeepLinkUri(uri);
    } on Object catch (error) {
      if (kDebugMode) {
        debugPrint('Failed to resolve initial app link: $error');
      }
    }
  }

  Future<void> _handleDeepLinkUri(Uri uri) async {
    if (await recordDesktopSmokeUri(uri)) return;
    final deepLink = resolveMobileDeepLink(uri);
    if (deepLink == null) return;

    if (deepLink.openExternally) {
      await launchExternalMobileDeepLink(uri);
      return;
    }

    OnboardingGate.instance.deferForSession();
    _pendingDeepLink = deepLink;
    await _openPendingDeepLinkIfReady();
  }

  Future<void> _openPendingDeepLinkIfReady() async {
    final deepLink = _pendingDeepLink;
    if (deepLink == null) return;
    if (_authCubit.state.status != AuthStatus.authenticated) return;

    final canOpen = await _selectWorkspaceForDeepLink(deepLink);
    if (!canOpen) return;

    _pendingDeepLink = null;
    _router.go(deepLink.location);
  }

  Future<bool> _selectWorkspaceForDeepLink(MobileDeepLink deepLink) async {
    final workspaceSlug = deepLink.workspaceSlug?.trim();
    if (workspaceSlug == null || workspaceSlug.isEmpty) {
      return true;
    }

    if (_workspaceCubit.state.workspaces.isEmpty ||
        _workspaceCubit.state.status != WorkspaceStatus.loaded) {
      await _workspaceCubit.loadWorkspaces();
    }

    final targetWorkspace = _workspaceForSlug(workspaceSlug);
    if (targetWorkspace == null) {
      _pendingDeepLink = null;
      _router.go(Routes.workspaceSelect);
      return false;
    }

    if (_workspaceCubit.state.currentWorkspace?.id != targetWorkspace.id) {
      await _workspaceCubit.selectWorkspace(targetWorkspace);
    }

    return true;
  }

  Workspace? _workspaceForSlug(String workspaceSlug) {
    final normalized = workspaceSlug.trim();
    for (final workspace in _workspaceCubit.state.workspaces) {
      if (normalized == workspace.id) {
        return workspace;
      }
      if (normalized == 'personal' && workspace.personal) {
        return workspace;
      }
    }
    return null;
  }

  /// Notification copy for the phase that just ended, in the app's locale.
  ({String title, String body}) _pomodoroNotificationCopy(PomodoroPhase ended) {
    final preferred =
        _localeCubit.state.locale ??
        WidgetsBinding.instance.platformDispatcher.locale;
    final l10n = lookupAppLocalizations(
      AppLocalizations.supportedLocales.any(
            (locale) => locale.languageCode == preferred.languageCode,
          )
          ? Locale(preferred.languageCode)
          : const Locale('en'),
    );
    return ended == PomodoroPhase.focus
        ? (
            title: l10n.timerPomodoroFocusDoneTitle,
            body: l10n.timerPomodoroFocusDoneBody,
          )
        : (
            title: l10n.timerPomodoroBreakDoneTitle,
            body: l10n.timerPomodoroBreakDoneBody,
          );
  }

  @override
  void dispose() {
    unawaited(_timeTrackerOfflineFlags?.cancel());
    unawaited(_habitsOfflineFlags?.cancel());
    unawaited(_chatOfflineFlags?.cancel());
    unawaited(_mobileFlags.close());
    _unregisterAssistantActions();
    _unregisterOfflinePreparation();
    _unbindSmartSync();
    _appLockLifecycle.dispose();
    _watchCompanion.dispose();
    unawaited(_appLinkSubscription?.cancel());
    _router.dispose();
    unawaited(_authCubit.close());
    unawaited(_appVersionCubit.close());
    unawaited(_workspaceCubit.close());
    unawaited(_localeCubit.close());
    _appearance.close();
    unawaited(_calendarSettingsCubit.close());
    unawaited(_financePreferencesCubit.close());
    unawaited(_appLockCubit.close());
    unawaited(_habitsAccessCubit.close());
    unawaited(_educationAccessCubit.close());
    unawaited(_audienceModeCubit.close());
    unawaited(_inventoryAccessCubit.close());
    unawaited(_cmsAccessCubit.close());
    unawaited(_lumenExperimentCubit.close());
    unawaited(_lumenWorkspaceCubit.close());
    unawaited(_mastermind.close());
    _inventoryRepository.dispose();
    unawaited(_appTabCubit.close());
    unawaited(_shellChromeActionsCubit.close());
    unawaited(_shellMiniNavCubit.close());
    unawaited(_shellProfileCubit.close());
    unawaited(_shellTitleOverrideCubit.close());
    unawaited(_pomodoroController.close());
    unawaited(PushNotificationService.instance.dispose());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MultiBlocProvider(
      providers: [
        BlocProvider.value(value: _authCubit),
        BlocProvider.value(value: _mobileFlags),
        BlocProvider.value(value: _appVersionCubit),
        BlocProvider.value(value: _workspaceCubit),
        BlocProvider.value(value: _localeCubit),
        ..._appearance.providers,
        BlocProvider.value(value: _calendarSettingsCubit),
        BlocProvider.value(value: _financePreferencesCubit),
        BlocProvider.value(value: _appLockCubit),
        BlocProvider.value(value: _habitsAccessCubit),
        BlocProvider.value(value: _educationAccessCubit),
        BlocProvider.value(value: _audienceModeCubit),
        BlocProvider.value(value: _inventoryAccessCubit),
        BlocProvider.value(value: _cmsAccessCubit),
        BlocProvider.value(value: _lumenExperimentCubit),
        BlocProvider.value(value: _lumenWorkspaceCubit),
        BlocProvider.value(value: _mastermind.access),
        BlocProvider.value(value: _mastermind.fleetAccess),
        BlocProvider.value(value: _mastermind.snapshot),
        RepositoryProvider.value(value: _mastermind),
        RepositoryProvider<AuthRepository>.value(value: _authRepo),
        RepositoryProvider.value(value: MiraAiConsentProvision.app),
        BlocProvider.value(value: _appTabCubit),
        BlocProvider.value(value: _shellChromeActionsCubit),
        BlocProvider.value(value: _shellMiniNavCubit),
        BlocProvider.value(value: _shellProfileCubit),
        BlocProvider.value(value: _shellTitleOverrideCubit),
        BlocProvider.value(value: _pomodoroController),
      ],
      child: CalendarTimezoneScope(
        child: MultiBlocListener(
          listeners: [
            BlocListener<AuthCubit, AuthState>(
              listenWhen: (prev, curr) =>
                  prev.status != curr.status || prev.user?.id != curr.user?.id,
              listener: (context, state) {
                MobileDiagnostics.instance.clearSession();
                _appLockLifecycle.accountOrLockChanged();
                SmartSyncRuntime.accountChanged(
                  signedIn: state.status == AuthStatus.authenticated,
                );
                _syncOfflinePreparationScope(resetWorkspace: true);
                _bindAudienceMode();
                ProfileCubit.clearMemoryCache();
                _appearance.bindAccount(AppAppearance.accountId(state));
                // The device Pomodoro belongs to one account.
                unawaited(_pomodoroController.restore(state.user?.id));
                if (state.status != AuthStatus.authenticated) {
                  _pushSessionUserId = null;
                }
                if (state.status == AuthStatus.authenticated) {
                  unawaited(_startPushSession(state.user!.id));
                  context.read<ShellProfileCubit>().primeFromAuthenticatedUser(
                    state.user!,
                  );
                  unawaited(
                    context.read<ShellProfileCubit>().loadFromAuthenticatedUser(
                      state.user!,
                    ),
                  );
                  unawaited(
                    context.read<AppLockCubit>().load(lockIfEnabled: true),
                  );
                  unawaited(_loadWorkspacesWithReminders());
                  unawaited(_openPendingDeepLinkIfReady());
                  _syncWatchCompanion();
                } else if (state.status == AuthStatus.unauthenticated) {
                  unawaited(_watchCompanion.clearSession());
                  unawaited(ReminderService.instance.stopSession());
                  context.read<AppLockCubit>().resetLockState();
                  unawaited(context.read<ShellProfileCubit>().clear());
                  unawaited(context.read<WorkspaceCubit>().clearWorkspaces());
                }
              },
            ),
            mastermindAuthResetListener(_mastermind),
            BlocListener<MobileFlags, MobileFlagsState>(
              listener: (_, flags) => _registerFlaggedOfflineProducts(flags),
            ),
            BlocListener<WorkspaceCubit, WorkspaceState>(
              listenWhen: (previous, current) =>
                  previous.currentWorkspace?.id != current.currentWorkspace?.id,
              listener: (context, state) {
                _syncOfflinePreparationScope();
                _bindAudienceMode();
                _syncWorkspaceAccess(state.currentWorkspace?.id);
                _syncWatchCompanion();
                if (!_recordAccountWorkspace(state)) return;
                unawaited(CacheWarmupCoordinator.instance.prewarmBoot());
                unawaited(_openPendingDeepLinkIfReady());
              },
            ),
          ],
          child: BlocBuilder<LocaleCubit, LocaleState>(
            builder: (context, localeState) {
              return BlocBuilder<ThemeCubit, ThemeState>(
                builder: (context, themeState) {
                  final appearance = themeState.appearance;
                  final sorbet = AppAppearance.sorbetOf(context);
                  return shad.ShadcnApp.router(
                    debugShowCheckedModeBanner: false,
                    theme: AppearanceTheme.shadThemeFor(
                      appearance,
                      sorbet,
                      Brightness.light,
                    ),
                    darkTheme: AppearanceTheme.shadThemeFor(
                      appearance,
                      sorbet,
                      Brightness.dark,
                    ),
                    themeMode: themeState.themeMode,
                    locale: localeState.locale,
                    localizationsDelegates: const [
                      ...AppLocalizations.localizationsDelegates,
                      AppShadcnLocalizationsDelegate(),
                    ],
                    supportedLocales: AppLocalizations.supportedLocales,
                    routerConfig: _router,
                    builder: (context, child) {
                      final delegate = _router.routerDelegate;
                      final app = PaletteHost(_router, _taskRepository, child!);
                      final authIdentity = context.select<AuthCubit, String?>(
                        (cubit) => cubit.state.user?.id,
                      );
                      return AppAppearanceHost(
                        appearance: appearance,
                        sorbet: sorbet,
                        child: ShadcnMaterialBridge(
                          navigatorBoundary: (navigator) =>
                              MastermindPrivacyShield(
                                location: () =>
                                    delegate.currentConfiguration.uri.path,
                                child: AppLockBoundary.router(
                                  router: _router,
                                  accountIdentity: authIdentity,
                                  child: navigator,
                                ),
                              ),
                          child: _showRevocationWarnings(
                            AuthSessionBoundary(
                              identity: authIdentity,
                              child: DismissKeyboardOnPointerDown(
                                child: MobileMfaApprovalListener(
                                  child: AppVersionGate(child: app),
                                ),
                              ),
                            ),
                          ),
                        ),
                      );
                    },
                  );
                },
              );
            },
          ),
        ),
      ),
    );
  }
}
