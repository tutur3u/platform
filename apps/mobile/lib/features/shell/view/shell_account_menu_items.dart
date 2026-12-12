import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/interaction/app_haptics.dart';
import 'package:mobile/core/router/draft_route_guard.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/features/profile/view/profile_account_actions.dart';
import 'package:mobile/features/settings/cubit/locale_cubit.dart';
import 'package:mobile/features/settings/cubit/theme_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_state.dart';
import 'package:mobile/features/shell/cubit/sidebar_behavior.dart';
import 'package:mobile/features/shell/cubit/sidebar_behavior_cubit.dart';
import 'package:mobile/features/shell/view/account_presentation.dart';
import 'package:mobile/features/shell/view/shell_account_menu_style.dart';
import 'package:mobile/features/shell/view/shell_chrome_actions.dart';
import 'package:mobile/features/shell/view/shell_sidebar_geometry.dart';
import 'package:mobile/features/shell/view/shell_sidebar_mode_menu.dart';
import 'package:mobile/features/shell/view/shell_sidebar_workspace_switcher.dart';
import 'package:mobile/features/workspace/widgets/workspace_picker_row.dart';
import 'package:mobile/l10n/l10n.dart';

/// Key of the account menu's name and email header.
const shellAccountMenuHeaderKey = ValueKey<String>('shell-account-menu-header');

/// What the account menu needs from its trigger.
class ShellAccountMenuData {
  const ShellAccountMenuData({
    required this.identity,
    required this.workspace,
    required this.profile,
    required this.matchedLocation,
    required this.includeWorkspacePicker,
    required this.onProfileSelected,
    this.homeActions = const [],
    this.onNavigate,
  });

  final AccountIdentity? identity;
  final Workspace? workspace;
  final ShellProfileState? profile;
  final String matchedLocation;
  final bool includeWorkspacePicker;

  /// Opens Profile; the shell closes any drawer first.
  final VoidCallback onProfileSelected;

  /// Home's Timeline and Customize actions, grouped under the identity.
  final List<ShellActionSpec> homeActions;

  /// Runs before the menu leaves the current page, such as closing a drawer.
  final VoidCallback? onNavigate;
}

/// Keep device-specific account actions under the identity. The main menu
/// exposes the same destinations on every signed-in page.
List<Widget> shellAccountMenuChildren(
  BuildContext context,
  ShellAccountMenuData data,
) {
  final l10n = context.l10n;
  final colors = AppTokens.of(context).colorScheme;
  final language = _languageMenu(context);
  final theme = _themeMenu(context);
  final identity = data.identity;
  final workspace = data.workspace;
  final divider = Divider(height: 16, thickness: 1, color: colors.border);
  void navigate(String route) {
    if (data.matchedLocation == route) return;
    final router = GoRouter.of(context);
    data.onNavigate?.call();
    if (route == Routes.notifications) {
      router.go(route);
    } else {
      unawaited(router.push<void>(route));
    }
  }

  return [
    if (identity != null) ...[
      accountSubmenu(
        context,
        key: shellAccountMenuHeaderKey,
        minHeight: 56,
        choices: _accountActions(context, data),
        child: _ShellAccountMenuHeader(identity: identity),
      ),
      divider,
    ],
    _item(
      context,
      l10n.navSettings,
      LucideIcons.settings,
      () => navigate(Routes.settings),
    ),
    ?_sidebarMenu(context),
    if (language != null || theme != null) ...[divider, ?language, ?theme],
    if (identity != null) ...[
      if (workspace != null && !workspace.deleted) ...[
        divider,
        _CurrentPlan(workspace: workspace),
      ],
      divider,
      _item(
        context,
        l10n.accountFeedback,
        LucideIcons.messageSquare,
        () => navigate(Routes.settingsFeedback),
      ),
      _item(
        context,
        l10n.notificationsTitle,
        LucideIcons.bell,
        () => navigate(Routes.notifications),
      ),
      _item(
        context,
        l10n.authManageAccounts,
        LucideIcons.userCog,
        () => navigate(Routes.settingsAccounts),
      ),
      divider,
      _item(
        context,
        l10n.authLogOut,
        LucideIcons.logOut,
        () => unawaited(confirmProfileSignOut(context)),
        color: colors.destructive,
      ),
    ],
  ];
}

List<Widget> _accountActions(BuildContext context, ShellAccountMenuData data) {
  final l10n = context.l10n;
  return [
    _item(
      context,
      l10n.profileTitle,
      LucideIcons.circleUserRound,
      data.onProfileSelected,
    ),
    for (final action in data.homeActions)
      _item(
        context,
        action.tooltip ?? action.id,
        action.icon,
        action.enabled && !action.isLoading && action.onPressed != null
            ? () {
                data.onNavigate?.call();
                action.onPressed!();
              }
            : null,
      ),
    if (data.includeWorkspacePicker && data.workspace != null)
      _item(
        context,
        l10n.settingsSwitchWorkspace,
        LucideIcons.layers,
        () => openSidebarWorkspacePicker(context),
      ),
    _item(
      context,
      l10n.authSwitchAccount,
      LucideIcons.users,
      () => unawaited(
        showProfileAccountSwitcher(
          context,
          profile: data.profile?.profile,
          avatarUrl: data.profile?.avatarUrl,
          beforeNavigate: data.onNavigate,
        ),
      ),
    ),
    _item(
      context,
      l10n.authAddAccount,
      LucideIcons.userPlus,
      () => unawaited(startAddAccountFlow(context)),
    ),
  ];
}

Widget? _sidebarMenu(BuildContext context) {
  final cubit = context.watch<SidebarBehaviorCubit?>();
  if (cubit == null || !cubit.state.ready) return null;
  final current =
      cubit.state.behavior ??
      defaultSidebarBehaviorFor(MediaQuery.sizeOf(context));
  return accountSubmenu(
    context,
    icon: LucideIcons.panelLeft,
    choices: [
      for (final behavior in SidebarBehavior.values)
        _choice(
          context,
          sidebarBehaviorLabel(context, behavior),
          LucideIcons.panelLeft,
          selected: current == behavior,
          onPressed: () => unawaited(cubit.setBehavior(behavior)),
        ),
    ],
    child: Text(context.l10n.appearanceSidebarTitle),
  );
}

Widget? _themeMenu(BuildContext context) {
  final cubit = context.watch<ThemeCubit?>();
  if (cubit == null) return null;
  final l10n = context.l10n;
  final current = cubit.state.themeMode;
  return accountSubmenu(
    context,
    icon: LucideIcons.palette,
    choices: [
      for (final (mode, label, icon) in [
        (ThemeMode.light, l10n.settingsThemeLight, LucideIcons.sun),
        (ThemeMode.dark, l10n.settingsThemeDark, LucideIcons.moon),
        (ThemeMode.system, l10n.settingsThemeSystem, LucideIcons.monitor),
      ]) ...[
        if (mode == ThemeMode.system)
          Divider(
            height: 11,
            thickness: 1,
            color: AppTokens.of(context).colorScheme.border,
          ),
        _choice(
          context,
          label,
          icon,
          selected: mode.name == current.name,
          onPressed: () => unawaited(
            cubit.setThemeMode(ThemeCubit.parseThemeMode(mode.name)),
          ),
        ),
      ],
    ],
    child: Text(l10n.settingsTheme),
  );
}

Widget? _languageMenu(BuildContext context) {
  final cubit = context.watch<LocaleCubit?>();
  if (cubit == null) return null;
  final l10n = context.l10n;
  final current = cubit.state.locale?.languageCode;
  return accountSubmenu(
    context,
    icon: LucideIcons.languages,
    choices: [
      _choice(
        context,
        l10n.settingsLanguageSystem,
        LucideIcons.monitor,
        selected: current == null,
        onPressed: () => unawaited(cubit.clearLocale()),
      ),
      for (final (code, label) in [
        ('en', l10n.settingsLanguageEnglish),
        ('vi', l10n.settingsLanguageVietnamese),
      ])
        _choice(
          context,
          label,
          LucideIcons.languages,
          selected: code == current,
          onPressed: () => unawaited(cubit.setLocale(Locale(code))),
        ),
    ],
    child: Text(l10n.settingsLanguage),
  );
}

Widget _choice(
  BuildContext context,
  String label,
  IconData icon, {
  required bool selected,
  required VoidCallback onPressed,
}) => Semantics(
  selected: selected,
  child: MenuItemButton(
    style: accountItemStyle(context, minWidth: 120),
    leadingIcon: Icon(selected ? LucideIcons.check : icon, size: 16),
    onPressed: selected
        ? null
        : () {
            unawaited(AppHaptics.selection());
            onPressed();
          },
    child: Text(label),
  ),
);

Widget _item(
  BuildContext context,
  String label,
  IconData? icon,
  VoidCallback? onPressed, {
  Color? color,
}) => MenuItemButton(
  style: accountItemStyle(context, color: color),
  leadingIcon: Icon(icon, size: 16, color: color),
  onPressed: onPressed == null
      ? null
      : () {
          if (DraftRouteGuard.instance.hasBlockingRoute) return;
          unawaited(AppHaptics.selection());
          onPressed();
        },
  child: Text(label, style: TextStyle(color: color)),
);

class _ShellAccountMenuHeader extends StatelessWidget {
  const _ShellAccountMenuHeader({required this.identity});

  final AccountIdentity identity;

  @override
  Widget build(BuildContext context) {
    final tokens = AppTokens.of(context);
    final email = identity.email;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          identity.name,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: tokens.typography.ui.copyWith(
            fontSize: 14,
            fontWeight: FontWeight.w600,
          ),
        ),
        if (email != null && email.isNotEmpty && email != identity.name)
          Text(
            email,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: tokens.typography.xSmall.copyWith(
              color: tokens.colorScheme.mutedForeground,
            ),
          ),
      ],
    );
  }
}

/// Flutter has no billing destination. Show the active workspace's tier
/// without presenting a payment or upgrade action.
class _CurrentPlan extends StatelessWidget {
  const _CurrentPlan({required this.workspace});

  final Workspace workspace;

  @override
  Widget build(BuildContext context) {
    final tokens = AppTokens.of(context);
    return MergeSemantics(
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 40),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: AppSpacing.sm),
          child: Row(
            spacing: AppSpacing.sm,
            children: [
              const Icon(LucideIcons.creditCard, size: 16),
              Expanded(
                flex: 3,
                child: Text(
                  context.l10n.accountCurrentPlan,
                  style: tokens.typography.ui.copyWith(fontSize: 14),
                ),
              ),
              Flexible(
                flex: 2,
                child: WorkspaceTierMarker(
                  label:
                      workspaceTierLabel(workspace.tier) ??
                      context.l10n.accountFreePlan,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// The Home page's account actions that the sidebar menu lists.
Iterable<ShellActionSpec> shellHomeAccountActions(
  ShellChromeActionsCubit? chrome,
  String location,
) {
  if (location != Routes.home) return const [];
  return chrome?.state
          .resolveForLocation(location)
          .where(isShellSidebarAction) ??
      const [];
}
