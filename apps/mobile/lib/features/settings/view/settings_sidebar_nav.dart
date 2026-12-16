import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/responsive/breakpoints.dart';
import 'package:mobile/core/responsive/responsive_values.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/repositories/workspace_permissions_repository.dart';
import 'package:mobile/features/apps/cubit/app_tab_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/settings/view/settings_row_layout.dart';
import 'package:mobile/features/settings/view/settings_search.dart';
import 'package:mobile/features/settings/view/settings_search_catalog.dart';
import 'package:mobile/features/settings/view/settings_section_header.dart';
import 'package:mobile/features/settings/view/settings_sections_catalog.dart';
import 'package:mobile/features/shell/view/shell_mini_nav.dart';
import 'package:mobile/features/shell/view/shell_sidebar_geometry.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/workspace_presentation.dart';
import 'package:mobile/l10n/l10n.dart';

class _SettingsShellFrameScope extends InheritedWidget {
  const _SettingsShellFrameScope({
    required this.railNavActive,
    required super.child,
  });

  final bool railNavActive;

  @override
  bool updateShouldNotify(_SettingsShellFrameScope oldWidget) =>
      railNavActive != oldWidget.railNavActive;
}

/// Wraps any Settings screen so desktop/rail layouts populate the unified main
/// sidebar with Settings sections via [ShellMiniNav] and show consistent
/// top-of-column search across every section, while compact/mobile layouts
/// leave the bottom dock untouched.
class SettingsShellFrame extends StatefulWidget {
  const SettingsShellFrame({
    required this.child,
    this.locationOverride,
    this.showInfrastructure,
    this.permissionsRepository,
    super.key,
  });

  final Widget child;
  final String? locationOverride;
  final bool? showInfrastructure;
  final WorkspacePermissionsRepository? permissionsRepository;

  /// True when an ancestor [SettingsShellFrame] currently owns the desktop
  /// rail sidebar navigation for this subtree.
  static bool isRailNavActive(BuildContext context) =>
      context
          .dependOnInheritedWidgetOfExactType<_SettingsShellFrameScope>()
          ?.railNavActive ??
      false;

  @visibleForTesting
  static void clearAccessCache() =>
      _SettingsShellFrameState._accessCache.clear();

  @override
  State<SettingsShellFrame> createState() => _SettingsShellFrameState();
}

class _SettingsShellFrameState extends State<SettingsShellFrame> {
  static const Duration _accessCacheTtl = Duration(minutes: 5);
  static final Map<(String, String), ({bool allowed, DateTime fetchedAt})>
  _accessCache = {};

  final Map<SettingsGroupId, bool> _expanded = {
    for (final group in SettingsGroupId.values) group: true,
  };
  final TextEditingController _searchController = TextEditingController();
  String _searchQuery = '';
  String? _lastLocation;

  bool _canManageMobileVersions = false;
  String? _checkedWorkspaceId;
  String? _checkedUserId;
  int _loadToken = 0;

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (widget.showInfrastructure == null && _isRailMode(context)) {
      _maybeLoadInfrastructureAccess();
    }
  }

  bool _isRailMode(BuildContext context) =>
      shellNavigationModeFor(MediaQuery.sizeOf(context)) ==
          ShellNavigationMode.rail &&
      lookupShellMiniNavCubit(context) != null;

  void _maybeLoadInfrastructureAccess() {
    final auth = context.read<AuthCubit?>()?.state;
    final userId = auth?.user?.id;
    final workspaceId = context
        .read<WorkspaceCubit?>()
        ?.state
        .currentWorkspace
        ?.id;
    if (_checkedUserId == userId && _checkedWorkspaceId == workspaceId) {
      return;
    }
    _checkedUserId = userId;
    _checkedWorkspaceId = workspaceId;
    final token = ++_loadToken;
    if (userId == null ||
        auth?.status != AuthStatus.authenticated ||
        workspaceId == null ||
        !isSystemWorkspaceId(workspaceId)) {
      if (_canManageMobileVersions) {
        setState(() => _canManageMobileVersions = false);
      }
      return;
    }
    final cacheKey = (userId, workspaceId);
    if (widget.permissionsRepository == null) {
      // Evict stale entries from other actors so account switches re-verify.
      _accessCache.removeWhere((key, _) => key.$1 != userId);
      final cached = _accessCache[cacheKey];
      if (cached != null &&
          DateTime.now().difference(cached.fetchedAt) < _accessCacheTtl) {
        if (cached.allowed != _canManageMobileVersions) {
          setState(() => _canManageMobileVersions = cached.allowed);
        }
        return;
      }
    }
    final repo =
        widget.permissionsRepository ?? WorkspacePermissionsRepository();
    unawaited(
      repo
          .getPermissions(wsId: rootWorkspaceId, userId: userId)
          .then((permissions) {
            if (!mounted || token != _loadToken) return;
            final allowed = permissions.containsPermission(
              manageWorkspaceRolesPermission,
            );
            if (widget.permissionsRepository == null) {
              _accessCache[cacheKey] = (
                allowed: allowed,
                fetchedAt: DateTime.now(),
              );
            }
            if (allowed != _canManageMobileVersions) {
              setState(() => _canManageMobileVersions = allowed);
            }
          })
          .catchError((Object _) {
            if (!mounted || token != _loadToken) return;
            if (_canManageMobileVersions) {
              setState(() => _canManageMobileVersions = false);
            }
          }),
    );
  }

  void _clearSearch() {
    if (_searchQuery.isEmpty && _searchController.text.isEmpty) return;
    _searchController.clear();
    _searchQuery = '';
  }

  void _handleBack(BuildContext context, String location) {
    final parent = parentSettingsSectionRoute(location);
    if (parent != null) {
      if (context.canPop()) {
        context.pop();
      } else {
        context.go(parent);
      }
      return;
    }
    final origin = context.read<AppTabCubit?>()?.state.appOrigin;
    final destination =
        origin != null &&
            origin.isNotEmpty &&
            !Routes.isSettingsHubLocation(origin)
        ? origin
        : Routes.home;
    context.go(destination);
  }

  String? _currentRouterLocation(GoRouter? router) {
    if (router == null) return null;
    final config = router.routerDelegate.currentConfiguration;
    if (config.isNotEmpty) {
      return config.last.matchedLocation;
    }
    return config.uri.path;
  }

  void _selectSection(BuildContext context, SettingsSectionSpec spec) {
    setState(_clearSearch);
    final router = GoRouter.maybeOf(context);
    if (router == null) return;
    final current = _currentRouterLocation(router);
    if (current == spec.route) return;
    router.go(spec.route);
  }

  void _openSearchRoute(
    BuildContext context,
    String location, {
    String? focusGroup,
  }) {
    FocusManager.instance.primaryFocus?.unfocus();
    setState(_clearSearch);
    if (focusGroup != null) {
      settingsFocusRequest.value = focusGroup;
    }
    GoRouter.maybeOf(context)?.go(location);
  }

  @override
  Widget build(BuildContext context) {
    if (SettingsShellFrame.isRailNavActive(context)) {
      return widget.child;
    }
    if (!_isRailMode(context)) {
      return _SettingsShellFrameScope(
        railNavActive: false,
        child: widget.child,
      );
    }

    // Rebuild when auth or workspace changes so conditional sections stay
    // up to date.
    context
      ..watch<AuthCubit?>()
      ..watch<WorkspaceCubit?>();
    if (widget.showInfrastructure == null) {
      _maybeLoadInfrastructureAccess();
    }

    final location =
        widget.locationOverride ??
        _currentRouterLocation(GoRouter.maybeOf(context)) ??
        Routes.settings;
    if (_lastLocation != null && _lastLocation != location) {
      _clearSearch();
    }
    _lastLocation = location;

    final showInfrastructure =
        widget.showInfrastructure ?? _canManageMobileVersions;
    final activeSection = settingsSectionForLocation(location);
    final groups = buildSettingsSectionGroups(
      context,
      showInfrastructure: showInfrastructure,
    );

    final items = <ShellMiniNavItemSpec>[
      ShellMiniNavItemSpec(
        id: 'back',
        icon: AppIcons.back,
        label: context.l10n.navBack,
        callbackToken: location,
        onPressed: () => _handleBack(context, location),
      ),
      for (final group in groups) ...[
        ShellMiniNavItemSpec(
          id: 'group-${group.id.name}',
          icon: LucideIcons.chevronDown,
          label: group.title,
          heading: true,
          expanded: _expanded[group.id] ?? true,
          callbackToken: _expanded[group.id] ?? true,
          onPressed: () => setState(() {
            _expanded[group.id] = !(_expanded[group.id] ?? true);
          }),
        ),
        if (_expanded[group.id] ?? true)
          for (final section in group.sections)
            ShellMiniNavItemSpec(
              id: 'section-${section.id.name}',
              icon: section.icon,
              label: section.title,
              selected: activeSection == section.id,
              callbackToken: (section.route, activeSection == section.id),
              onPressed: () => _selectSection(context, section),
            ),
      ],
    ];

    final searching = _searchQuery.trim().isNotEmpty;
    final width = MediaQuery.sizeOf(context).width;
    final horizontalPadding = AppLayout.gutter(Breakpoints.fromWidth(width));
    final maxColumnWidth =
        settingsSingleColumnMaxWidth(context.deviceClass) ?? double.infinity;

    return _SettingsShellFrameScope(
      railNavActive: true,
      child: Stack(
        fit: StackFit.expand,
        children: [
          ShellMiniNav(
            ownerId: 'settings-sidebar',
            locations: {Routes.normalizeLocation(location)},
            items: items,
          ),
          Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Align(
                alignment: Alignment.topCenter,
                child: ConstrainedBox(
                  constraints: BoxConstraints(maxWidth: maxColumnWidth),
                  child: Padding(
                    padding: EdgeInsets.fromLTRB(
                      horizontalPadding,
                      AppLayout.pageTop,
                      horizontalPadding,
                      AppSpacing.xs,
                    ),
                    child: SettingsSearchField(
                      controller: _searchController,
                      onChanged: (value) =>
                          setState(() => _searchQuery = value),
                    ),
                  ),
                ),
              ),
              Expanded(
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    Offstage(offstage: searching, child: widget.child),
                    if (searching)
                      Align(
                        alignment: Alignment.topCenter,
                        child: ConstrainedBox(
                          constraints: BoxConstraints(maxWidth: maxColumnWidth),
                          child: ListView(
                            padding: SettingsRowLayout.scrollPadding(
                              context,
                              horizontalPadding,
                            ),
                            children: [
                              SettingsSearchResults(
                                query: _searchQuery,
                                results: filterSettingsSearch(
                                  buildSettingsSearchEntries(
                                    context,
                                    showInfrastructure: showInfrastructure,
                                    onOpenRoute: (loc, {focusGroup}) =>
                                        _openSearchRoute(
                                          context,
                                          loc,
                                          focusGroup: focusGroup,
                                        ),
                                  ),
                                  _searchQuery,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
