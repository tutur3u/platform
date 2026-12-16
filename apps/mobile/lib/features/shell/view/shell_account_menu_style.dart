import 'package:flutter/material.dart';
import 'package:mobile/core/theme/dynamic_colors.dart';
import 'package:mobile/core/theme/sorbet/sorbet_tokens.dart';
import 'package:mobile/core/theme/sorbet/sorbet_web_inks.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/shell/view/shell_sidebar_geometry.dart';

/// Flutter lays submenus out at their intrinsic width. Give choices a minimum
/// width and let longer translations and enlarged type grow beyond it.
MenuStyle accountMenuStyle(BuildContext context, {bool root = false}) {
  final tokens = AppTokens.of(context);
  final colors = tokens.colorScheme;
  final width = (224 * MediaQuery.textScalerOf(context).scale(14) / 14).clamp(
    224.0,
    320.0,
  );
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

bool _highlighted(Set<WidgetState> states) =>
    !states.contains(WidgetState.disabled) &&
    (states.contains(WidgetState.hovered) ||
        states.contains(WidgetState.focused) ||
        states.contains(WidgetState.pressed));

ButtonStyle accountItemStyle(
  BuildContext context, {
  double minWidth = 0,
  double minHeight = 32,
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
    foregroundColor: colors.popoverForeground,
    iconColor: colors.mutedForeground,
    disabledForegroundColor: colors.popoverForeground.withValues(alpha: 0.5),
    disabledIconColor: colors.mutedForeground.withValues(alpha: 0.5),
    textStyle: tokens.typography.ui.copyWith(
      fontSize: 14,
      height: 20 / 14,
      fontWeight: FontWeight.w400,
    ),
    shape: RoundedRectangleBorder(
      borderRadius: tokens.interface.borderRadius(14),
    ),
    alignment: AlignmentDirectional.centerStart,
  ).copyWith(
    // The web highlights the focused item with the accent fill and text.
    backgroundColor: WidgetStateProperty.resolveWith(
      (states) => _highlighted(states) ? colors.accent : null,
    ),
    foregroundColor: WidgetStateProperty.resolveWith(
      (states) => states.contains(WidgetState.disabled)
          ? colors.popoverForeground.withValues(alpha: 0.5)
          : _highlighted(states)
          ? colors.accentForeground
          : colors.popoverForeground,
    ),
    overlayColor: const WidgetStatePropertyAll(Colors.transparent),
  );
}

/// The web account menu's icon tints (`text-dynamic-<hue>`).
enum AccountMenuTint { blue, purple, indigo, cyan, yellow, pink, orange, red }

/// The icon colour of a menu row tinted [tint]. An explicit icon colour
/// bypasses the disabled icon colour, so a disabled row dims its tint to half,
/// as the web's `data-disabled:opacity-50` does.
Color? accountMenuIconColor(
  BuildContext context,
  AccountMenuTint? tint, {
  required bool enabled,
}) => tint == null
    ? null
    : accountMenuTint(context, tint).withValues(alpha: enabled ? 1 : 0.5);

/// [tint] as tuturuuu.com paints it: the Sorbet ink under Sorbet, else the
/// classic dynamic colour.
Color accountMenuTint(BuildContext context, AccountMenuTint tint) {
  final sorbet = SorbetTokens.maybeOf(context);
  final web = SorbetWebInks.maybeOf(context);
  if (sorbet == null || web == null) {
    final classic = DynamicColors.of(context);
    return switch (tint) {
      AccountMenuTint.blue => classic.blue,
      AccountMenuTint.purple => classic.purple,
      AccountMenuTint.indigo => classic.indigo,
      AccountMenuTint.cyan => classic.cyan,
      AccountMenuTint.yellow => classic.yellow,
      AccountMenuTint.pink => classic.pink,
      AccountMenuTint.orange => classic.orange,
      AccountMenuTint.red => classic.red,
    };
  }
  final hues = sorbet.hues;
  return switch (tint) {
    AccountMenuTint.blue => hues.blue.ink,
    AccountMenuTint.purple => hues.purple.ink,
    AccountMenuTint.indigo => web.indigo,
    AccountMenuTint.cyan => web.cyan,
    AccountMenuTint.yellow => hues.yellow.ink,
    AccountMenuTint.pink => hues.pink.ink,
    AccountMenuTint.orange => hues.orange.ink,
    AccountMenuTint.red => hues.red.ink,
  };
}

/// The web's `DropdownMenuSeparator`: a hairline with 4dp above and below.
Widget accountMenuDivider(BuildContext context) => Divider(
  height: 9,
  thickness: 1,
  color: AppTokens.of(context).colorScheme.border,
);

SubmenuButton accountSubmenu(
  BuildContext context, {
  required Widget child,
  required List<Widget> choices,
  Key? key,
  IconData? icon,
  AccountMenuTint? tint,
  double minHeight = 32,
}) => SubmenuButton(
  key: key,
  style: accountItemStyle(context, minHeight: minHeight),
  menuStyle: accountMenuStyle(context),
  alignmentOffset: const Offset(AppSpacing.sm, 0),
  leadingIcon: icon == null
      ? null
      : Icon(
          icon,
          size: 16,
          color: tint == null ? null : accountMenuTint(context, tint),
        ),
  submenuIcon: const WidgetStatePropertyAll(
    Icon(LucideIcons.chevronRight, size: 16),
  ),
  menuChildren: choices,
  child: child,
);
