import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/interaction/app_haptics.dart';
import 'package:mobile/core/router/draft_route_guard.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/apps/cubit/app_tab_cubit.dart';
import 'package:mobile/features/apps/models/app_category.dart';
import 'package:mobile/features/apps/models/app_module.dart';
import 'package:mobile/features/apps/registry/app_registry.dart';
import 'package:mobile/features/apps/widgets/apps_picker_editor.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/shell/view/shell_sidebar_geometry.dart';
import 'package:mobile/features/shell/view/shell_sidebar_row.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mobile/l10n/l10n.dart';

/// Keep dock icons untouched. Map native registry glyphs to their Lucide
/// counterparts in both the app list and the nested sidebar.
IconData shellSidebarIcon(IconData icon) => switch (icon) {
  Icons.calendar_today_outlined ||
  Icons.view_agenda_outlined => LucideIcons.calendarDays,
  Icons.folder_copy_outlined => LucideIcons.folder,
  Icons.description_outlined => LucideIcons.fileText,
  Icons.note_alt_outlined => LucideIcons.notebookPen,
  Icons.web_stories_outlined => LucideIcons.panelsTopLeft,
  Icons.school_outlined => LucideIcons.graduationCap,
  Icons.badge_outlined => LucideIcons.contact,
  Icons.video_call_outlined => LucideIcons.video,
  Icons.inventory_2_outlined => LucideIcons.package,
  Icons.point_of_sale_outlined => LucideIcons.shoppingCart,
  Icons.storefront_outlined => LucideIcons.store,
  Icons.timer_outlined => LucideIcons.timer,
  Icons.tune_rounded => LucideIcons.settings,
  Icons.history_outlined ||
  Icons.history_rounded ||
  Icons.history => LucideIcons.history,
  Icons.home_outlined => LucideIcons.house,
  Icons.bar_chart_outlined => LucideIcons.chartColumn,
  Icons.pending_actions => LucideIcons.clipboardList,
  Icons.repeat_rounded => LucideIcons.repeat,
  Icons.auto_awesome_outlined => LucideIcons.sparkles,
  _ => icon,
};

class ShellSidebarApps extends StatelessWidget {
  const ShellSidebarApps({
    required this.extended,
    required this.onNavigate,
    super.key,
  });

  final bool extended;
  final VoidCallback onNavigate;

  @override
  Widget build(BuildContext context) {
    final tabs = context.watch<AppTabCubit>();
    final user = context.select<AuthCubit?, String?>(
      (auth) => auth?.state.status == AuthStatus.authenticated
          ? auth?.state.user?.id
          : null,
    );
    final scope = context.watch<WorkspaceCubit?>()?.state;
    final workspace = scope?.currentWorkspace?.id;
    if (user == null || scope == null || workspace == null) {
      return const SizedBox.shrink();
    }
    if (scope.moduleVisibilityStatus == WorkspaceStatus.error) {
      return ShellSidebarRow(
        extended: extended,
        glyph: const Icon(LucideIcons.refreshCw),
        label: context.l10n.commonRetry,
        onTap: context.read<WorkspaceCubit>().retryModuleVisibility,
      );
    }
    if (!scope.moduleVisibilityResolved) return const SizedBox.shrink();
    final l10n = context.l10n;
    final modules = arrangeApps(AppRegistry.modules(context), tabs).where(
      (module) =>
          scope.canLaunchModule(module.id) &&
          !tabs.state.hiddenAppIds.contains(module.id),
    );
    final pins = tabs.state.pinnedAppIds;
    final groups = <AppCategory?, List<AppModule>>{};
    for (final module in modules) {
      final group = pins.contains(module.id)
          ? null
          : AppCategory.forModule(module.id);
      (groups[group] ??= []).add(module);
    }
    groups[null]?.sort(
      (a, b) => pins.indexOf(a.id).compareTo(pins.indexOf(b.id)),
    );
    void launch(AppModule module) {
      // A permission or workspace transition can precede the next build.
      final auth = context.read<AuthCubit?>()?.state;
      final current = context.read<WorkspaceCubit?>()?.state;
      if (DraftRouteGuard.instance.hasBlockingRoute ||
          auth?.status != AuthStatus.authenticated ||
          auth?.user?.id != user ||
          current?.currentWorkspace?.id != workspace ||
          current?.canLaunchModule(module.id) != true ||
          !module.visibleIn(context, listen: false) ||
          tabs.state.hiddenAppIds.contains(module.id)) {
        return;
      }
      onNavigate();
      unawaited(AppHaptics.selection());
      unawaited(tabs.select(module));
      context.go(module.route);
    }

    return Column(
      key: ValueKey((user, workspace)),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: AppSpacing.xxs,
      children: [
        for (final category in [null, ...AppCategory.values])
          if (groups[category] case final items?)
            _Category(
              key: ValueKey(category),
              title: category?.label(l10n) ?? l10n.appsPinnedSection,
              extended: extended,
              modules: items,
              onSelected: launch,
            ),
      ],
    );
  }
}

class _Category extends StatefulWidget {
  const _Category({
    required this.extended,
    required this.modules,
    required this.title,
    required this.onSelected,
    super.key,
  });

  final bool extended;
  final List<AppModule> modules;
  final String title;
  final ValueChanged<AppModule> onSelected;

  @override
  State<_Category> createState() => _CategoryState();
}

class _CategoryState extends State<_Category> {
  bool _open = true;

  @override
  Widget build(BuildContext context) {
    final tokens = AppTokens.of(context);
    final muted = tokens.colorScheme.mutedForeground;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: AppSpacing.xxs,
      children: [
        if (widget.extended)
          Semantics(
            expanded: _open,
            button: true,
            child: InkWell(
              borderRadius: BorderRadius.circular(6),
              onTap: () => setState(() => _open = !_open),
              child: Container(
                constraints: BoxConstraints(
                  minHeight: sidebarTargetHeight(32.5),
                ),
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        widget.title.toUpperCase(),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: tokens.typography.xSmall.copyWith(
                          fontSize: 11,
                          height: 1.5,
                          letterSpacing: .55,
                          fontWeight: FontWeight.w600,
                          color: muted,
                        ),
                      ),
                    ),
                    Icon(
                      _open
                          ? LucideIcons.chevronDown
                          : LucideIcons.chevronRight,
                      size: 12,
                      color: muted,
                    ),
                  ],
                ),
              ),
            ),
          )
        else
          Divider(
            height: 32.5,
            indent: 8,
            endIndent: 8,
            color: tokens.colorScheme.border,
          ),
        if (_open || !widget.extended)
          for (final module in widget.modules)
            ShellSidebarRow(
              key: ValueKey('sidebar-app-${module.id}'),
              extended: widget.extended,
              glyph: Icon(shellSidebarIcon(module.icon), size: 20),
              label: module.label(context.l10n),
              onTap: () => widget.onSelected(module),
              trailing: module.miniAppNavItems.isNotEmpty
                  ? Icon(LucideIcons.chevronRight, color: muted)
                  : null,
            ),
      ],
    );
  }
}
