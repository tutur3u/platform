import 'dart:async';

import 'package:flutter/material.dart';
import 'package:mobile/core/interaction/app_haptics.dart';
import 'package:mobile/core/layout/layout_tokens.dart';
import 'package:mobile/core/router/draft_route_guard.dart';
import 'package:mobile/core/theme/appearance/appearance_scope.dart';
import 'package:mobile/core/ui/icons/app_icons.dart';
import 'package:mobile/core/ui/tokens/app_tokens.dart';
import 'package:mobile/features/shell/view/custom_navigation_bar.dart';
import 'package:mobile/features/shell/view/shell_chrome_style.dart';
import 'package:mobile/features/shell/view/shell_dock_bar.dart';
import 'package:mobile/features/shell/view/shell_dock_nav_icon.dart';
import 'package:mobile/features/shell/view/shell_rail_sections.dart';
import 'package:mobile/features/shell/view/shell_sidebar_account.dart';
import 'package:mobile/features/shell/view/shell_sidebar_apps.dart';
import 'package:mobile/features/shell/view/shell_sidebar_brand.dart';
import 'package:mobile/features/shell/view/shell_sidebar_dock_layout.dart';
import 'package:mobile/features/shell/view/shell_sidebar_frame.dart';
import 'package:mobile/features/shell/view/shell_sidebar_row.dart';
import 'package:mobile/features/shell/view/shell_sidebar_workspace_switcher.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

export 'package:mobile/features/shell/view/shell_sidebar_account.dart';
export 'package:mobile/features/shell/view/shell_sidebar_body.dart';
export 'package:mobile/features/shell/view/shell_sidebar_destination_title.dart';
export 'package:mobile/features/shell/view/shell_sidebar_dock_layout.dart';
export 'package:mobile/features/shell/view/shell_sidebar_geometry.dart';

/// Full-height leading navigation for wide layouts, with Back and a
/// persistent brand header and account footer.
///
/// The icon rail (tablets from 768dp) shows each destination's label as a
/// tooltip; the [extended] sidebar (laptops and desktops) shows it beside
/// the icon. Both start at the top, like the web sidebar, and end at a
/// hairline against the page.
class ShellNavigationRail extends StatelessWidget {
  const ShellNavigationRail({
    required this.items,
    required this.selectedKey,
    required this.onSelected,
    this.footer,
    this.leading,
    this.modeMenu,
    this.onBrandTap,
    this.onHome,
    this.onLaunch,
    this.onSettings,
    this.settingsSelected = false,
    this.moduleTitle,
    this.apps,
    this.workspaceSwitcher,
    this.extended = false,
    super.key,
  });

  final List<shad.NavigationItem> items;
  final Key? selectedKey;
  final ValueChanged<Key?> onSelected;
  final Widget? footer;
  final Widget? leading;
  final Widget? modeMenu;
  final VoidCallback? onBrandTap;
  final VoidCallback? onHome;
  final VoidCallback? onLaunch;
  final VoidCallback? onSettings;
  final bool settingsSelected;
  final String? moduleTitle;
  final Widget? apps;

  /// The current workspace and its switcher, below the brand as on web.
  final Widget? workspaceSwitcher;
  final bool extended;

  @override
  Widget build(BuildContext context) {
    final style = ShellChromeStyle.of(context);
    final rtl = Directionality.of(context) == TextDirection.rtl;
    final destinations = [
      for (final item in items)
        _RailDestination(
          key: item.key,
          item: item,
          extended: extended,
          selected: item.key == selectedKey,
          onTap: () {
            unawaited(AppHaptics.selection());
            onSelected(item.key);
          },
        ),
    ];
    return DecoratedBox(
      key: const ValueKey('shell-navigation-rail'),
      decoration: BoxDecoration(
        color: AppearanceScope.hasAmbientBackground(context)
            ? Colors.transparent
            : style.page,
        border: BorderDirectional(end: BorderSide(color: style.border)),
      ),
      child: Material(
        type: MaterialType.transparency,
        child: SafeArea(
          right: rtl,
          left: !rtl,
          child: Padding(
            padding: const EdgeInsetsDirectional.only(end: 1),
            child: FocusTraversalGroup(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  ShellSidebarBrand(
                    extended: extended,
                    onReveal: onBrandTap,
                    onHome: onHome,
                    onLaunch: onLaunch,
                    title: moduleTitle,
                  ),
                  if (workspaceSwitcher case final picker?) ...[
                    Padding(
                      padding: const EdgeInsetsDirectional.fromSTEB(8, 0, 7, 8),
                      child: picker,
                    ),
                    Divider(height: 1, color: style.border),
                  ],
                  if (leading case final back?) ...[
                    Padding(
                      padding: const EdgeInsetsDirectional.fromSTEB(8, 8, 7, 8),
                      child: back,
                    ),
                    if (extended && moduleTitle != null)
                      Padding(
                        padding: const EdgeInsetsDirectional.fromSTEB(
                          16,
                          0,
                          16,
                          4,
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Text(
                              moduleTitle!.toUpperCase(),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: AppTokens.of(context).typography.ui
                                  .copyWith(
                                    fontSize: 14,
                                    height: 20 / 14,
                                    letterSpacing: .7,
                                    color: style.mutedForeground,
                                    fontWeight: FontWeight.w600,
                                  ),
                            ),
                            const SizedBox(height: AppSpacing.md),
                            Divider(height: 1, color: style.border),
                          ],
                        ),
                      ),
                  ],
                  Expanded(
                    child: SingleChildScrollView(
                      key: ValueKey(moduleTitle),
                      padding: const EdgeInsetsDirectional.fromSTEB(8, 8, 7, 8),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        spacing: AppSpacing.xxs,
                        children: [...destinations, ?apps],
                      ),
                    ),
                  ),
                  if (modeMenu != null || onSettings != null) ...[
                    Divider(height: 1, color: style.border),
                    Padding(
                      padding: const EdgeInsetsDirectional.fromSTEB(8, 8, 7, 8),
                      child: _Utilities(
                        extended: extended,
                        settingsSelected: settingsSelected,
                        onSettings: onSettings,
                        modeMenu: modeMenu,
                      ),
                    ),
                  ],
                  if (footer case final account?) ...[
                    Divider(height: 1, color: style.border),
                    Padding(
                      padding: const EdgeInsetsDirectional.fromSTEB(8, 8, 7, 8),
                      child: account,
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _Utilities extends StatelessWidget {
  const _Utilities({
    required this.extended,
    required this.onSettings,
    required this.settingsSelected,
    required this.modeMenu,
  });

  final bool extended;
  final VoidCallback? onSettings;
  final bool settingsSelected;
  final Widget? modeMenu;

  @override
  Widget build(BuildContext context) {
    final settings = ShellSidebarRow(
      key: const ValueKey('sidebar-settings'),
      extended: extended,
      selected: settingsSelected,
      glyph: const Icon(LucideIcons.settings),
      label: context.l10n.navSettings,
      onTap: onSettings,
    );
    if (!extended) {
      return Column(children: [if (onSettings != null) settings, ?modeMenu]);
    }
    return Row(
      children: [
        if (onSettings != null) Expanded(child: settings),
        ?modeMenu,
      ],
    );
  }
}

class _RailDestination extends StatelessWidget {
  const _RailDestination({
    required this.item,
    required this.selected,
    required this.extended,
    required this.onTap,
    super.key,
  });

  final shad.NavigationItem item;
  final bool selected;
  final bool extended;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final enabled = item.enabled ?? true;
    final label = shellNavigationItemLabel(item);
    final icon = switch (item.child) {
      final ShellDockNavIcon glyph => glyph,
      _ => null,
    };
    if (icon != null && icon.heading) {
      return ShellRailSectionHeading(
        label: icon.label,
        expanded: icon.expanded,
        count: icon.count,
        extended: extended,
        onTap: enabled ? onTap : null,
      );
    }
    final count = icon?.count;
    final counted = count != null && count > 0;
    final glyph = switch (icon) {
      null => item.child,
      ShellDockNavIcon(:final image?) => SizedBox.square(
        dimension: 20,
        child: FittedBox(child: SizedBox.square(dimension: 22, child: image)),
      ),
      ShellDockNavIcon(dotColor: final color?) => SizedBox.square(
        dimension: 10,
        child: DecoratedBox(
          decoration: BoxDecoration(color: color, shape: BoxShape.circle),
        ),
      ),
      _ => Icon(shellSidebarIcon(icon.icon)),
    };
    return ShellSidebarRow(
      extended: extended,
      glyph: counted && !extended ? Badge(child: glyph) : glyph,
      label: label ?? '',
      value: counted ? '$count' : null,
      selected: selected,
      onTap: enabled ? onTap : null,
      trailing: counted
          ? ShellRailCount(count: count)
          : icon?.dropdown == true
          ? const Icon(LucideIcons.chevronDown)
          : null,
    );
  }
}

/// The localized label a shell destination already carries as its
/// accessible name, reused as the rail's tooltip and the sidebar's label.
String? shellNavigationItemLabel(shad.NavigationItem item) {
  final label = switch (item.child) {
    final ShellDockNavIcon icon => icon.label,
    final Semantics semantics => semantics.properties.label,
    _ => null,
  };
  return label == null || label.isEmpty ? null : label;
}

class ShellSidebarScaffold extends StatelessWidget {
  const ShellSidebarScaffold({
    required this.location,
    required this.showSidebar,
    required this.includeWorkspacePicker,
    required this.onHome,
    required this.onLaunch,
    required this.onSettings,
    required this.settingsSelected,
    required this.moduleTitle,
    required this.showApps,
    required this.items,
    required this.selectedKey,
    required this.onSelected,
    required this.onProfileSelected,
    required this.body,
    this.compactFooter,
    this.back,
    super.key,
  });

  final String location;
  final bool showSidebar;
  final bool includeWorkspacePicker;
  final VoidCallback onHome;
  final VoidCallback onLaunch;
  final VoidCallback onSettings;
  final bool settingsSelected;
  final String? moduleTitle;
  final bool showApps;
  final List<shad.NavigationItem> items;
  final Key? selectedKey;
  final ValueChanged<Key?> onSelected;
  final VoidCallback onProfileSelected;
  final Widget body;
  final Widget? compactFooter;
  final ShellDockBackZone? back;

  @override
  Widget build(BuildContext context) => shad.Scaffold(
    footers: [if (compactFooter case final footer?) footer],
    // Phones navigate with the dock and the Apps grid, so the sidebar
    // exists only where it docks beside the page.
    child: ShellSidebarFrame(
      location: location,
      railBuilder: showSidebar ? _buildRail : null,
      body: body,
    ),
  );

  Widget _buildRail(
    bool extended,
    Widget modeMenu,
    VoidCallback dismiss, {
    VoidCallback? onBrandTap,
  }) {
    final back = showSidebar ? this.back : null;
    final drafts = DraftRouteGuard.instance;
    VoidCallback navigate(VoidCallback action) => () {
      if (drafts.hasBlockingRoute) return;
      dismiss();
      action();
    };

    return ShellNavigationRail(
      onHome: navigate(onHome),
      onLaunch: navigate(onLaunch),
      onSettings: navigate(onSettings),
      settingsSelected: settingsSelected,
      moduleTitle: moduleTitle,
      apps: showApps
          ? ShellSidebarApps(extended: extended, onNavigate: dismiss)
          : null,
      workspaceSwitcher: includeWorkspacePicker
          ? ShellSidebarWorkspaceSwitcher(extended: extended)
          : null,
      leading: back == null
          ? null
          : ShellSidebarRow(
              key: const ValueKey('shell-dock-back'),
              extended: extended,
              glyph: const Icon(LucideIcons.arrowLeft),
              label: back.back.label,
              onTap: !back.back.enabled
                  ? null
                  : () {
                      dismiss();
                      if (drafts.hasBlockingRoute) {
                        unawaited(drafts.requestBack());
                      } else {
                        back.onTap();
                      }
                    },
              onLongPress: back.back.enabled && back.onLongPress != null
                  ? navigate(back.onLongPress!)
                  : null,
            ),
      modeMenu: showSidebar ? modeMenu : null,
      onBrandTap: onBrandTap,
      items: items,
      selectedKey: selectedKey,
      onSelected: (key) {
        final child = items.where((item) => item.key == key).firstOrNull?.child;
        if (child is! ShellDockNavIcon || !child.heading) {
          if (drafts.hasBlockingRoute) return;
          dismiss();
        }
        onSelected(key);
      },
      extended: extended,
      footer: ShellSidebarAccount(
        extended: extended,
        matchedLocation: location,
        includeWorkspacePicker: includeWorkspacePicker,
        onNavigate: dismiss,
        onProfileSelected: navigate(onProfileSelected),
      ),
    );
  }
}

class ShellLayeredNavigation extends StatelessWidget {
  const ShellLayeredNavigation({
    required this.compact,
    required this.mini,
    required this.navKey,
    required this.selected,
    required this.destinations,
    required this.onSelected,
    required this.minItemWidth,
    required this.miniBackWidth,
    required this.compactHeight,
    required this.onHorizontalDragEnd,
    required this.wrapGlobal,
    super.key,
  });

  final bool compact;
  final bool mini;
  final Key navKey;
  final Key? selected;
  final List<shad.NavigationItem> destinations;
  final ValueChanged<Key?> onSelected;
  final double minItemWidth;
  final double miniBackWidth;
  final double compactHeight;
  final ValueChanged<DragEndDetails> onHorizontalDragEnd;
  final Widget Function(BuildContext, Widget) wrapGlobal;

  @override
  Widget build(BuildContext context) {
    final navigation = compact
        ? shad.NavigationBar(
            key: navKey,
            selectedKey: selected,
            padding: EdgeInsets.symmetric(
              horizontal: mini ? 4 : 8,
              vertical: 4,
            ),
            onSelected: onSelected,
            children: [
              for (final (index, item) in destinations.indexed)
                if (mini && index == 0)
                  ConstrainedBox(
                    constraints: BoxConstraints(minWidth: miniBackWidth),
                    child: item,
                  )
                else
                  Expanded(child: item),
            ],
          )
        : CustomNavigationBar(
            key: navKey,
            selectedKey: selected,
            onSelected: onSelected,
            expandItems: false,
            minItemWidth: minItemWidth,
            children: destinations,
          );
    return ShellLayeredDock(
      compact: compact,
      compactHeight: compactHeight,
      onHorizontalDragEnd: onHorizontalDragEnd,
      child: mini
          ? navigation
          : Builder(builder: (context) => wrapGlobal(context, navigation)),
    );
  }
}
