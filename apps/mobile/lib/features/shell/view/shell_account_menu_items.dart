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

  /// Home's Timeline action, grouped under the identity.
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
  final language = _languageMenu(context);
  final theme = _themeMenu(context);
  final sidebar = _sidebarMenu(context);
  final identity = data.identity;
  final workspace = data.workspace;
  final divider = accountMenuDivider(context);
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
        minHeight: 48,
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
      tint: AccountMenuTint.blue,
    ),
    // Groups follow the web menu: preferences, then the plan with Feedback
    // and Notifications, then accounts, then Log out.
    if (sidebar != null || language != null || theme != null) ...[
      divider,
      ?sidebar,
      ?language,
      ?theme,
    ],
    if (identity != null) ...[
      divider,
      if (workspace != null && !workspace.deleted)
        _CurrentPlan(workspace: workspace),
      _item(
        context,
        l10n.accountFeedback,
        LucideIcons.messageSquare,
        () => navigate(Routes.settingsFeedback),
        tint: AccountMenuTint.yellow,
      ),
      _item(
        context,
        l10n.notificationsTitle,
        LucideIcons.bell,
        () => navigate(Routes.notifications),
        tint: AccountMenuTint.pink,
      ),
      divider,
      _item(
        context,
        l10n.authManageAccounts,
        LucideIcons.users,
        () => navigate(Routes.settingsAccounts),
        tint: AccountMenuTint.orange,
      ),
      divider,
      _item(
        context,
        l10n.authLogOut,
        LucideIcons.logOut,
        () => unawaited(confirmProfileSignOut(context)),
        tint: AccountMenuTint.red,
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
      LucideIcons.userRound,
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
      tint: AccountMenuTint.orange,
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
      tint: AccountMenuTint.orange,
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
    tint: AccountMenuTint.purple,
    choices: [
      for (final behavior in SidebarBehavior.values)
        _choice(
          context,
          sidebarBehaviorLabel(context, behavior),
          switch (behavior) {
            SidebarBehavior.expanded => LucideIcons.panelLeftOpen,
            SidebarBehavior.collapsed => LucideIcons.panelLeftClose,
            SidebarBehavior.hover => LucideIcons.squareMousePointer,
            SidebarBehavior.minimal => LucideIcons.panelLeft,
          },
          tint: AccountMenuTint.purple,
          trailingCheck: true,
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
    tint: AccountMenuTint.cyan,
    choices: [
      for (final (mode, label, icon, tint) in [
        (
          ThemeMode.light,
          l10n.settingsThemeLight,
          LucideIcons.sun,
          AccountMenuTint.yellow,
        ),
        (
          ThemeMode.dark,
          l10n.settingsThemeDark,
          LucideIcons.moon,
          AccountMenuTint.purple,
        ),
        (ThemeMode.system, l10n.settingsThemeSystem, LucideIcons.monitor, null),
      ]) ...[
        if (mode == ThemeMode.system) accountMenuDivider(context),
        _choice(
          context,
          label,
          icon,
          tint: tint,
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
    icon: LucideIcons.globe,
    tint: AccountMenuTint.indigo,
    choices: [
      for (final (code, label) in [
        ('en', l10n.settingsLanguageEnglish),
        ('vi', l10n.settingsLanguageVietnamese),
      ])
        _choice(
          context,
          label,
          LucideIcons.hexagon,
          tint: AccountMenuTint.indigo,
          selected: code == current,
          onPressed: () => unawaited(cubit.setLocale(Locale(code))),
        ),
      accountMenuDivider(context),
      _choice(
        context,
        l10n.settingsLanguageSystem,
        LucideIcons.monitor,
        selected: current == null,
        onPressed: () => unawaited(cubit.clearLocale()),
      ),
    ],
    child: Text(l10n.settingsLanguage),
  );
}

/// A submenu choice. As on the web, the selected one is disabled and shows a
/// check: in place of its icon, or after the label with [trailingCheck].
Widget _choice(
  BuildContext context,
  String label,
  IconData icon, {
  required bool selected,
  required VoidCallback onPressed,
  AccountMenuTint? tint,
  bool trailingCheck = false,
}) {
  final color = accountMenuIconColor(context, tint, enabled: !selected);
  return Semantics(
    selected: selected,
    child: MenuItemButton(
      style: accountItemStyle(context, minWidth: 120),
      leadingIcon: Icon(
        selected && !trailingCheck ? LucideIcons.check : icon,
        size: 16,
        color: color,
      ),
      trailingIcon: selected && trailingCheck
          ? const Icon(LucideIcons.check, size: 16)
          : null,
      onPressed: selected
          ? null
          : () {
              unawaited(AppHaptics.selection());
              onPressed();
            },
      child: Text(label),
    ),
  );
}

/// An action row; [tint] colours its icon as the web does, never its label.
Widget _item(
  BuildContext context,
  String label,
  IconData? icon,
  VoidCallback? onPressed, {
  AccountMenuTint? tint,
}) => MenuItemButton(
  style: accountItemStyle(context),
  leadingIcon: Icon(
    icon,
    size: 16,
    color: accountMenuIconColor(context, tint, enabled: onPressed != null),
  ),
  onPressed: onPressed == null
      ? null
      : () {
          if (DraftRouteGuard.instance.hasBlockingRoute) return;
          unawaited(AppHaptics.selection());
          onPressed();
        },
  child: Text(label),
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
            height: 20 / 14,
            fontWeight: FontWeight.w500,
          ),
        ),
        if (email != null && email.isNotEmpty && email != identity.name)
          Text(
            email,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            // The web header's email: `text-xs opacity-70`.
            style: tokens.typography.xSmall.copyWith(
              height: 16 / 12,
              color: tokens.colorScheme.popoverForeground.withValues(
                alpha: 0.7,
              ),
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
              Icon(
                LucideIcons.creditCard,
                size: 16,
                color: accountMenuTint(context, AccountMenuTint.purple),
              ),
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
