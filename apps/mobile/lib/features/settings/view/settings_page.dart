import 'dart:async';

import 'package:flutter/material.dart' hide AppBar, Scaffold;
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/cache/cache_context.dart';
import 'package:mobile/core/interaction/app_haptics.dart';
import 'package:mobile/core/responsive/responsive_padding.dart';
import 'package:mobile/core/responsive/responsive_values.dart';
import 'package:mobile/core/responsive/responsive_wrapper.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/theme/appearance/appearance_settings.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/repositories/settings_repository.dart';
import 'package:mobile/data/repositories/workspace_permissions_repository.dart';
import 'package:mobile/features/assistant/consent/mira_ai_consent_controller.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/desktop_update/desktop_update_settings.dart';
import 'package:mobile/features/guest/offline_preference.dart';
import 'package:mobile/features/guest/sync/guest_sync_sheet.dart';
import 'package:mobile/features/mastermind/access/mastermind_access_cubit.dart';
import 'package:mobile/features/onboarding/view/onboarding_page.dart';
import 'package:mobile/features/settings/cubit/calendar_settings_cubit.dart';
import 'package:mobile/features/settings/cubit/locale_cubit.dart';
import 'package:mobile/features/settings/view/blocked_people_settings_tile.dart';
import 'package:mobile/features/settings/view/experiments/experiments_settings_section.dart';
import 'package:mobile/features/settings/view/link_browser_settings_tile.dart';
import 'package:mobile/features/settings/view/mastermind_push_settings.dart';
import 'package:mobile/features/settings/view/mira_ai_consent_settings_tile.dart';
import 'package:mobile/features/settings/view/product_settings_section.dart';
import 'package:mobile/features/settings/view/push_settings_tile.dart';
import 'package:mobile/features/settings/view/settings_account_section.dart';
import 'package:mobile/features/settings/view/settings_diagnostics.dart';
import 'package:mobile/features/settings/view/settings_dialogs.dart';
import 'package:mobile/features/settings/view/settings_dock_search.dart';
import 'package:mobile/features/settings/view/settings_row_layout.dart';
import 'package:mobile/features/settings/view/settings_search.dart';
import 'package:mobile/features/settings/view/settings_search_catalog.dart';
import 'package:mobile/features/settings/view/settings_section_header.dart';
import 'package:mobile/features/settings/view/settings_sections_catalog.dart';
import 'package:mobile/features/settings/view/settings_session_section.dart';
import 'package:mobile/features/settings/view/settings_sidebar_nav.dart';
import 'package:mobile/features/settings/view/settings_widgets.dart';
import 'package:mobile/features/settings/view/telemetry_settings_tile.dart';
import 'package:mobile/features/settings/view/timezone_settings_tile.dart';
import 'package:mobile/features/settings/view/workspace_timezone_settings_tile.dart';
import 'package:mobile/features/shell/view/shell_sidebar_geometry.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mobile/features/workspace/workspace_presentation.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:mobile/widgets/nova_loading_indicator.dart';
import 'package:mobile/widgets/staggered_entry.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

part 'settings_page_actions.dart';
part 'settings_page_search.dart';
part 'settings_page_sections.dart';
part 'settings_page_widgets.dart';
part 'settings_preferences_section.dart';

enum SettingsSectionDestination {
  overview,
  preferences,
  notifications,
  privacy,
  apps,
  experiments,
  infrastructure,
  about,
  session,
}

class SettingsPage extends StatelessWidget {
  const SettingsPage({
    super.key,
    this.section = SettingsSectionDestination.overview,
    this.permissionsRepository,
  });

  final SettingsSectionDestination section;
  final WorkspacePermissionsRepository? permissionsRepository;

  @override
  Widget build(BuildContext context) {
    return _SettingsView(
      section: section,
      permissionsRepository: permissionsRepository,
    );
  }
}

class _SettingsView extends StatefulWidget {
  const _SettingsView({required this.section, this.permissionsRepository});

  final SettingsSectionDestination section;
  final WorkspacePermissionsRepository? permissionsRepository;

  @override
  State<_SettingsView> createState() => _SettingsViewState();
}

class _SettingsViewState extends State<_SettingsView>
    with _SettingsPageActions, _SettingsPageSearch {
  Future<PackageInfo>? _packageInfoFuture;
  late final WorkspacePermissionsRepository _workspacePermissionsRepository;
  String? _loadedWorkspaceId;
  bool _canManageMobileVersions = false;
  String? _mobileVersionsAccessWorkspaceId;
  int _mobileVersionsAccessLoadToken = 0;
  int _timezonePermissionsRevision = 0;

  bool get _needsPreferencesData =>
      widget.section == SettingsSectionDestination.preferences ||
      widget.section == SettingsSectionDestination.overview;

  String get _sectionLocation => switch (widget.section) {
    SettingsSectionDestination.overview => Routes.settings,
    SettingsSectionDestination.preferences => Routes.settingsPreferences,
    SettingsSectionDestination.notifications => Routes.settingsNotifications,
    SettingsSectionDestination.privacy => Routes.settingsPrivacy,
    SettingsSectionDestination.apps => Routes.settingsApps,
    SettingsSectionDestination.experiments => Routes.settingsExperiments,
    SettingsSectionDestination.infrastructure => Routes.settingsInfrastructure,
    SettingsSectionDestination.about => Routes.settingsAbout,
    SettingsSectionDestination.session => Routes.settingsSession,
  };

  @override
  void initState() {
    super.initState();
    _workspacePermissionsRepository =
        widget.permissionsRepository ?? WorkspacePermissionsRepository();
    if (widget.section == SettingsSectionDestination.about) {
      _packageInfoFuture = PackageInfo.fromPlatform();
    }
    final workspaceId = context
        .read<WorkspaceCubit>()
        .state
        .currentWorkspace
        ?.id;
    if (widget.section == SettingsSectionDestination.preferences &&
        workspaceId != null) {
      unawaited(_loadWorkspaceCalendarPreference(workspaceId));
    }
    if (_needsPreferencesData) {
      unawaited(_loadAppearanceIntro());
    }
    if (widget.section == SettingsSectionDestination.overview) {
      unawaited(_loadMobileVersionsAccess(workspaceId, forceReload: true));
    }
    if (widget.section == SettingsSectionDestination.overview ||
        widget.section == SettingsSectionDestination.preferences ||
        widget.section == SettingsSectionDestination.notifications ||
        widget.section == SettingsSectionDestination.privacy) {
      _listenForFocusRequests();
    }
  }

  @override
  Widget build(BuildContext context) {
    final horizontalPadding = ResponsivePadding.horizontal(context.deviceClass);
    final railMode =
        shellNavigationModeFor(MediaQuery.sizeOf(context)) ==
        ShellNavigationMode.rail;

    return SettingsShellFrame(
      locationOverride: _sectionLocation,
      showInfrastructure: widget.section == SettingsSectionDestination.overview
          ? _canManageMobileVersions
          : null,
      permissionsRepository: _workspacePermissionsRepository,
      child: MultiBlocListener(
        listeners: [
          if ((widget.section == SettingsSectionDestination.overview ||
                  widget.section == SettingsSectionDestination.preferences) &&
              context.read<AuthCubit?>() != null)
            BlocListener<AuthCubit, AuthState>(
              listenWhen: (previous, current) =>
                  previous.user?.id != current.user?.id ||
                  previous.status != current.status,
              listener: (context, state) {
                _loadedWorkspaceId = null;
                _mobileVersionsAccessWorkspaceId = null;
                setState(() => _timezonePermissionsRevision++);
                if (widget.section == SettingsSectionDestination.overview) {
                  unawaited(
                    _loadMobileVersionsAccess(
                      context.read<WorkspaceCubit>().state.currentWorkspace?.id,
                      forceReload: true,
                    ),
                  );
                }
              },
            ),
          BlocListener<WorkspaceCubit, WorkspaceState>(
            listenWhen: (previous, current) =>
                previous.currentWorkspace?.id != current.currentWorkspace?.id,
            listener: (context, state) {
              final workspaceId = state.currentWorkspace?.id;
              if (widget.section == SettingsSectionDestination.preferences &&
                  workspaceId != null) {
                unawaited(_loadWorkspaceCalendarPreference(workspaceId));
              }
              if (widget.section == SettingsSectionDestination.overview) {
                unawaited(_loadMobileVersionsAccess(workspaceId));
              }
            },
          ),
        ],
        child: shad.Scaffold(
          child: FutureBuilder<PackageInfo>(
            future: _packageInfoFuture,
            builder: (context, snapshot) {
              final packageInfo = snapshot.data;
              return NovaRefreshIndicator(
                onRefresh: () => _refresh(context),
                child: ResponsiveWrapper(
                  maxWidth: settingsSingleColumnMaxWidth(context.deviceClass),
                  child: ListView(
                    keyboardDismissBehavior:
                        ScrollViewKeyboardDismissBehavior.onDrag,
                    scrollCacheExtent:
                        widget.section == SettingsSectionDestination.overview
                        ? const ScrollCacheExtent.pixels(100000)
                        : null,
                    physics: const AlwaysScrollableScrollPhysics(
                      parent: BouncingScrollPhysics(),
                    ),
                    padding: SettingsRowLayout.scrollPadding(
                      context,
                      horizontalPadding,
                    ),
                    children: _buildSettingsChildren(
                      context: context,
                      packageInfo: packageInfo,
                      railMode: railMode,
                    ),
                  ),
                ),
              );
            },
          ),
        ),
      ),
    );
  }

  List<Widget> _buildSettingsChildren({
    required BuildContext context,
    required PackageInfo? packageInfo,
    required bool railMode,
  }) {
    final l10n = context.l10n;
    switch (widget.section) {
      case SettingsSectionDestination.overview:
        final searching = _searchQuery.trim().isNotEmpty;
        final framedInRail =
            railMode && SettingsShellFrame.isRailNavActive(context);
        return [
          if (railMode && !framedInRail)
            Padding(
              padding: const EdgeInsets.only(
                bottom: SettingsRowLayout.groupGap,
              ),
              child: SettingsSearchField(
                controller: _searchController,
                onChanged: _onSearchChanged,
              ),
            )
          else if (!railMode)
            SettingsDockSearch(
              ownerId: 'settings-root-search',
              location: Routes.settings,
              controller: _searchController,
              hint: l10n.settingsSearchPlaceholder,
              active: _searchActive,
              onActiveChanged: (active) =>
                  setState(() => _searchActive = active),
              onChanged: _onSearchChanged,
              fallback: Padding(
                padding: const EdgeInsets.only(
                  bottom: SettingsRowLayout.groupGap,
                ),
                child: SettingsSearchField(
                  controller: _searchController,
                  onChanged: _onSearchChanged,
                ),
              ),
            ),
          if (searching && !framedInRail)
            SettingsSearchResults(
              query: _searchQuery,
              results: filterSettingsSearch(
                _searchEntries(
                  context,
                  showInfrastructure: _canManageMobileVersions,
                  packageInfo: packageInfo,
                ),
                _searchQuery,
              ),
            )
          else if (railMode) ...[
            SettingsSectionHeader(
              title: l10n.settingsProfile,
              description: l10n.settingsProfileSectionDescription,
            ),
            StaggeredEntry(
              index: 0,
              playOnceKey: 'settings-root-account',
              child: SettingsCompactSection(
                key: _anchor('account'),
                title: l10n.settingsAccountSectionTitle,
                children: const [
                  SettingsProfileRow(key: ValueKey('settings-profile-row')),
                ],
              ),
            ),
          ] else
            _SettingsMobileSectionList(
              showInfrastructure: _canManageMobileVersions,
              appearanceIsNew: !_appearanceIntroSeen,
              onOpenAppearance: _openAppearance,
              anchors: _anchor,
            ),
        ];
      case SettingsSectionDestination.preferences:
        return [
          if (railMode)
            SettingsSectionHeader(
              title: l10n.settingsGeneralGroup,
              description: l10n.settingsGeneralPreferencesDescription,
            ),
          StaggeredEntry(
            index: 0,
            playOnceKey: 'settings-preferences',
            child: _buildGeneralPreferencesSection(context),
          ),
        ];
      case SettingsSectionDestination.notifications:
        return [
          if (railMode)
            SettingsSectionHeader(
              title: l10n.settingsNotificationsTitle,
              description: l10n.settingsNotificationsDescription,
            ),
          StaggeredEntry(
            index: 0,
            playOnceKey: 'settings-notifications',
            child: _NotificationsSection(anchors: _anchor),
          ),
        ];
      case SettingsSectionDestination.privacy:
        return [
          if (railMode)
            SettingsSectionHeader(
              title: l10n.settingsPrivacyOfflineTitle,
              description: l10n.settingsPrivacyOfflineDescription,
            ),
          StaggeredEntry(
            index: 0,
            playOnceKey: 'settings-privacy',
            child: _PrivacyOfflineSection(anchors: _anchor),
          ),
        ];
      case SettingsSectionDestination.apps:
        return [
          if (railMode)
            SettingsSectionHeader(
              title: l10n.settingsAppsGroup,
              description: l10n.settingsAppsDescription,
            ),
          StaggeredEntry(
            index: 0,
            playOnceKey: 'settings-apps',
            child: ProductSettingsSection(
              key: _anchor('apps'),
              showCaption: false,
            ),
          ),
        ];
      case SettingsSectionDestination.experiments:
        return [
          if (railMode)
            SettingsSectionHeader(
              title: l10n.settingsExperimentsTitle,
              description: l10n.settingsExperimentsDescription,
            ),
          StaggeredEntry(
            index: 0,
            playOnceKey: 'settings-experiments',
            child: ExperimentsSettingsSection(key: _anchor('experiments')),
          ),
        ];
      case SettingsSectionDestination.infrastructure:
        return [
          if (railMode)
            SettingsSectionHeader(
              title: l10n.settingsInfrastructureSectionTitle,
              description: l10n.settingsInfrastructureSectionDescription,
            ),
          const StaggeredEntry(
            index: 0,
            playOnceKey: 'settings-infrastructure',
            child: _InfrastructureSection(),
          ),
        ];
      case SettingsSectionDestination.about:
        return [
          if (railMode)
            SettingsSectionHeader(
              title: l10n.settingsAboutSupportTitle,
              description: l10n.settingsAboutSupportDescription,
            ),
          StaggeredEntry(
            index: 0,
            playOnceKey: 'settings-about',
            child: _AboutSection(packageInfo: packageInfo),
          ),
        ];
      case SettingsSectionDestination.session:
        return [
          if (railMode)
            SettingsSectionHeader(
              title: l10n.settingsSecurityTitle,
              description: l10n.settingsSecurityDescription,
            ),
          StaggeredEntry(
            index: 0,
            playOnceKey: 'settings-session',
            child: SessionSettingsSection(
              onSignOut: () => unawaited(_showSignOutDialog()),
            ),
          ),
        ];
    }
  }

  Widget _buildGeneralPreferencesSection(BuildContext context) {
    return _GeneralPreferencesSection(
      permissionsRepository: _workspacePermissionsRepository,
      permissionsRevision: _timezonePermissionsRevision,
      languageLabel: _localeDisplayName(
        Localizations.localeOf(context),
        context.read<LocaleCubit>().state.locale,
        context.l10n,
      ),
      onChangeLanguage: () => unawaited(_showLanguageDialog()),
      hapticsEnabled: AppHaptics.enabled,
      onToggleHaptics: () => unawaited(_showHapticsDialog()),
      anchors: _anchor,
    );
  }

  Future<void> _loadWorkspaceCalendarPreference(String workspaceId) async {
    if (_loadedWorkspaceId == workspaceId) {
      return;
    }

    _loadedWorkspaceId = workspaceId;
    await context.read<CalendarSettingsCubit>().loadWorkspacePreference(
      workspaceId,
    );
  }

  Future<void> _loadMobileVersionsAccess(
    String? workspaceId, {
    bool forceReload = false,
  }) async {
    if (!forceReload && _mobileVersionsAccessWorkspaceId == workspaceId) {
      return;
    }

    _mobileVersionsAccessWorkspaceId = workspaceId;
    final requestToken = ++_mobileVersionsAccessLoadToken;

    final auth = context.read<AuthCubit?>()?.state;
    final userId = auth?.user?.id;
    setState(() => _canManageMobileVersions = false);
    if (userId == null ||
        auth?.status != AuthStatus.authenticated ||
        workspaceId == null ||
        !isSystemWorkspaceId(workspaceId)) {
      if (!mounted || requestToken != _mobileVersionsAccessLoadToken) {
        return;
      }
      setState(() => _canManageMobileVersions = false);
      return;
    }

    var allowed = false;
    try {
      final permissions = await _workspacePermissionsRepository.getPermissions(
        wsId: rootWorkspaceId,
        userId: userId,
      );
      allowed = permissions.containsPermission(manageWorkspaceRolesPermission);
    } on Exception {
      // Loading or failed access never exposes an administrative destination.
    }
    if (!mounted || requestToken != _mobileVersionsAccessLoadToken) return;
    setState(() => _canManageMobileVersions = allowed);
  }

  Future<void> _refresh(BuildContext context) async {
    setState(() => _timezonePermissionsRevision++);
    final workspaceCubit = context.read<WorkspaceCubit>();
    final calendarCubit = context.read<CalendarSettingsCubit>();
    final currentWorkspaceId = workspaceCubit.state.currentWorkspace?.id;

    await Future.wait([
      workspaceCubit.loadWorkspaces(forceRefresh: true),
      workspaceCubit.refreshLimits(),
      if (widget.section == SettingsSectionDestination.preferences)
        calendarCubit.loadUserPreference(),
      if (widget.section == SettingsSectionDestination.overview)
        _loadMobileVersionsAccess(currentWorkspaceId, forceReload: true),
      if (widget.section == SettingsSectionDestination.preferences &&
          currentWorkspaceId != null)
        calendarCubit.loadWorkspacePreference(currentWorkspaceId),
    ]);
  }
}
