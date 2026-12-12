import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/shell/view/shell_sidebar_geometry.dart';

/// Flutter lays submenus out at their intrinsic width. Give choices a minimum
/// width and let longer translations and enlarged type grow beyond it.
MenuStyle accountMenuStyle(BuildContext context, {bool root = false}) {
  final tokens = AppTokens.of(context);
  final colors = tokens.colorScheme;
  final width = (224 * MediaQuery.textScalerOf(context).scale(14) / 14)
      .clamp(224.0, 320.0)
      .toDouble();
  return MenuStyle(
    alignment: root
        ? AlignmentDirectional.bottomEnd
        : AlignmentDirectional.topEnd,
    visualDensity: VisualDensity.standard,
    padding: const WidgetStatePropertyAll(EdgeInsets.all(AppSpacing.xs)),
    fixedSize: root ? WidgetStatePropertyAll(Size.fromWidth(width)) : null,
    backgroundColor: WidgetStatePropertyAll(colors.popover),
    surfaceTintColor: const WidgetStatePropertyAll(Colors.transparent),
    side: WidgetStatePropertyAll(BorderSide(color: colors.border)),
    shape: WidgetStatePropertyAll(
      RoundedRectangleBorder(borderRadius: tokens.interface.borderRadius(18)),
    ),
  );
}

ButtonStyle accountItemStyle(
  BuildContext context, {
  double minWidth = 0,
  double minHeight = 32,
  Color? color,
}) {
  final tokens = AppTokens.of(context);
  final colors = tokens.colorScheme;
  return TextButton.styleFrom(
    minimumSize: Size(
      minWidth,
      minHeight >= kMinInteractiveDimension
          ? minHeight
          : sidebarTargetHeight(minHeight),
    ),
    maximumSize: const Size.fromWidth(320),
    padding: const EdgeInsets.symmetric(horizontal: AppSpacing.sm),
    visualDensity: VisualDensity.standard,
    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
    foregroundColor: color ?? colors.popoverForeground,
    textStyle: tokens.typography.ui.copyWith(
      fontSize: 14,
      height: 20 / 14,
      fontWeight: FontWeight.w400,
    ),
    shape: RoundedRectangleBorder(
      borderRadius: tokens.interface.borderRadius(14),
    ),
    alignment: AlignmentDirectional.centerStart,
  );
}

SubmenuButton accountSubmenu(
  BuildContext context, {
  required Widget child,
  required List<Widget> choices,
  Key? key,
  IconData? icon,
  double minHeight = 32,
}) => SubmenuButton(
  key: key,
  style: accountItemStyle(context, minHeight: minHeight),
  menuStyle: accountMenuStyle(context),
  alignmentOffset: const Offset(AppSpacing.sm, 0),
  leadingIcon: icon == null ? null : Icon(icon, size: 16),
  submenuIcon: const WidgetStatePropertyAll(
    Icon(Icons.chevron_right, size: 16),
  ),
  menuChildren: choices,
  child: child,
);
