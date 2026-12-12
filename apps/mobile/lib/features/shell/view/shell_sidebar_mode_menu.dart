import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/shell/cubit/sidebar_behavior.dart';
import 'package:mobile/features/shell/view/shell_sidebar_geometry.dart';
import 'package:mobile/l10n/l10n.dart';

String sidebarBehaviorLabel(BuildContext context, SidebarBehavior behavior) {
  final l10n = context.l10n;
  return switch (behavior) {
    SidebarBehavior.expanded => l10n.appearanceSidebarExpanded,
    SidebarBehavior.collapsed => l10n.appearanceSidebarCollapsed,
    SidebarBehavior.hover => l10n.appearanceSidebarHover,
    SidebarBehavior.minimal => l10n.appearanceSidebarMinimal,
  };
}

class ShellSidebarModeMenu extends StatelessWidget {
  const ShellSidebarModeMenu({
    required this.extended,
    required this.behavior,
    required this.onSelected,
    super.key,
  });

  final bool extended;
  final SidebarBehavior behavior;
  final ValueChanged<SidebarBehavior>? onSelected;

  @override
  Widget build(BuildContext context) {
    final colors = AppTokens.of(context).colorScheme;
    final rtl = Directionality.of(context) == TextDirection.rtl;
    final height = sidebarTargetHeight();
    const inset = AppSpacing.xs;
    final toEdge = extended
        ? height + AppSpacing.sm
        : (shellNavigationRailExtent + height) / 2;
    // Anchor beside the rail and align the last choice with its trigger.
    final menuHeight =
        SidebarBehavior.values.length * kMinInteractiveDimension + 2 * inset;
    return PopupMenuButton<SidebarBehavior>(
      tooltip: context.l10n.appearanceSidebarTitle,
      enabled: onSelected != null,
      color: colors.popover,
      position: PopupMenuPosition.over,
      offset: Offset(rtl ? -toEdge : toEdge, height - menuHeight),
      menuPadding: const EdgeInsets.symmetric(vertical: inset),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(AppRadius.sm),
        side: BorderSide(color: colors.border),
      ),
      padding: EdgeInsets.zero,
      iconSize: 16,
      style: IconButton.styleFrom(
        minimumSize: Size.square(height),
        visualDensity: VisualDensity.standard,
        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
      ),
      icon: const Icon(LucideIcons.panelLeft),
      onSelected: onSelected,
      itemBuilder: (context) => [
        for (final value in SidebarBehavior.values)
          CheckedPopupMenuItem(
            value: value,
            checked: value == behavior,
            child: Text(sidebarBehaviorLabel(context, value)),
          ),
      ],
    );
  }
}

class ShellSidebarLogoTrigger extends StatelessWidget {
  const ShellSidebarLogoTrigger({required this.onTap, super.key});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final rtl = Directionality.of(context) == TextDirection.rtl;
    final colors = AppTokens.of(context).colorScheme;
    return SafeArea(
      key: const ValueKey('shell-sidebar-logo'),
      left: !rtl,
      right: rtl,
      bottom: false,
      child: Padding(
        padding: const EdgeInsets.only(top: AppSpacing.sm),
        child: Center(
          child: IconButton(
            style: IconButton.styleFrom(
              minimumSize: const Size.square(48),
              side: BorderSide(color: colors.border),
              backgroundColor: colors.card,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(AppRadius.sm),
              ),
            ),
            tooltip: context.l10n.appearanceSidebarOpen,
            onPressed: onTap,
            icon: Image.asset(
              'assets/logos/transparent.png',
              width: 28,
              height: 28,
            ),
          ),
        ),
      ),
    );
  }
}
