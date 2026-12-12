import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/shell/view/shell_chrome_style.dart';
import 'package:mobile/features/shell/view/shell_sidebar_geometry.dart';

/// The shared slot keeps every glyph on the same axis when a rail expands.
/// The label starts 8dp inside the slot, as in SidebarNavigationItemContent.
class ShellSidebarLine extends StatelessWidget {
  const ShellSidebarLine({
    required this.extended,
    required this.glyph,
    required this.label,
    this.trailing,
    super.key,
  });

  final bool extended;
  final Widget glyph;
  final Widget label;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) => Row(
    children: [
      SizedBox(
        width: shellNavigationRailSlot - AppSpacing.sm,
        child: Padding(
          padding: const EdgeInsetsDirectional.only(start: AppSpacing.sm),
          child: Center(child: glyph),
        ),
      ),
      if (extended) ...[
        Expanded(child: label),
        ?trailing,
        const SizedBox(width: AppSpacing.sm),
      ],
    ],
  );
}

class ShellSidebarRow extends StatelessWidget {
  const ShellSidebarRow({
    required this.extended,
    required this.glyph,
    required this.label,
    required this.onTap,
    this.onLongPress,
    this.selected = false,
    this.trailing,
    this.value,
    super.key,
  });

  final bool extended;
  final Widget glyph;
  final String label;
  final VoidCallback? onTap;
  final VoidCallback? onLongPress;
  final bool selected;
  final Widget? trailing;
  final String? value;

  @override
  Widget build(BuildContext context) {
    final style = ShellChromeStyle.of(context);
    final tokens = AppTokens.of(context);
    final ink = selected ? style.navSelectedInk : style.foreground;
    final touch = switch (defaultTargetPlatform) {
      TargetPlatform.iOS ||
      TargetPlatform.android ||
      TargetPlatform.fuchsia => true,
      _ => false,
    };
    final height = touch
        ? kMinInteractiveDimension
        : shellNavigationSidebarRowHeight;
    final radius = BorderRadius.circular(6);
    final row = Semantics(
      container: true,
      label: label,
      value: value,
      button: true,
      selected: selected,
      enabled: onTap != null,
      onTap: onTap,
      onLongPress: onLongPress,
      excludeSemantics: true,
      child: Material(
        color: selected ? style.navSelectedFill : Colors.transparent,
        borderRadius: radius,
        animationDuration: style.motion(context, style.fast),
        child: InkWell(
          onTap: onTap,
          onLongPress: onLongPress,
          hoverColor: style.navSelectedFill,
          focusColor: style.borderStrong,
          borderRadius: radius,
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: height),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: AppSpacing.sm),
              child: Opacity(
                opacity: onTap == null ? 0.5 : 1,
                child: IconTheme.merge(
                  data: IconThemeData(size: 16, color: ink),
                  child: ShellSidebarLine(
                    extended: extended,
                    glyph: glyph,
                    label: Text(
                      label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: tokens.typography.ui.copyWith(
                        height: 20 / 14,
                        fontSize: 14,
                        color: ink,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                    trailing: trailing,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    if (extended) return row;
    return AppTooltip(
      message: label,
      triggerMode: onLongPress == null
          ? TooltipTriggerMode.longPress
          : TooltipTriggerMode.manual,
      excludeFromSemantics: true,
      preferBelow: false,
      child: row,
    );
  }
}
