import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile/core/input/desktop_shortcut_platform.dart';
import 'package:mobile/core/responsive/breakpoints.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/shell/view/shell_dock_surface.dart';
import 'package:mobile/features/shell/view/shell_navigation_rail.dart';

bool usesMailActionBar(BuildContext context) {
  final size = MediaQuery.sizeOf(context);
  return shellNavigationModeFor(size) == ShellNavigationMode.rail ||
      size.shortestSide >= Breakpoints.mediumMin;
}

/// Desktop platforms bind every Mail command. Elsewhere, such as a tablet with
/// a hardware keyboard, only a bare Escape is bound, to close the reading pane.
bool mailKeyboardBinds(LogicalKeyboardKey key, {required bool modified}) =>
    supportsDesktopShortcuts() ||
    (key == LogicalKeyboardKey.escape && !modified);

/// Mail owns the surface and measures it against the viewport that contains it.
/// A horizontal scroll keeps translated labels intact on narrow reading panes.
class MailActionBar extends StatelessWidget {
  const MailActionBar({
    required this.label,
    required this.children,
    this.bottomClearance,
    this.liveRegion = false,
    this.surfaceKey,
    this.fadesContent = false,
    super.key,
  });

  static const double _outerGutter = 12;
  static const double _innerGutter = 8;
  static const double _maxWidth = 720;

  /// Space the buttons have in a viewport of [width].
  static double innerWidth(double width) =>
      math.min(width - _outerGutter * 2, _maxWidth) - _innerGutter * 2;

  final String label;
  final List<Widget> children;

  /// Identifies the painted bar, which is smaller than this widget.
  final Key? surfaceKey;
  final double? bottomClearance;
  final bool liveRegion;

  /// Fades out text that scrolls behind the bar before it reaches the buttons.
  final bool fadesContent;

  @override
  Widget build(BuildContext context) {
    final colors = AppTokens.of(context).colorScheme;
    final bottom = bottomClearance ?? MediaQuery.paddingOf(context).bottom;
    final bar = Padding(
      padding: EdgeInsets.fromLTRB(
        _outerGutter,
        fadesContent ? ShellDockFade.textFadeHeight : 8,
        _outerGutter,
        bottom + 12,
      ),
      child: Align(
        alignment: Alignment.bottomCenter,
        heightFactor: 1,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minWidth: 144, maxWidth: _maxWidth),
          child: Semantics(
            container: true,
            label: label,
            liveRegion: liveRegion,
            child: Material(
              key: surfaceKey,
              color: colors.background,
              shape: RoundedRectangleBorder(
                side: BorderSide(color: colors.border),
                borderRadius: BorderRadius.circular(16),
              ),
              clipBehavior: Clip.antiAlias,
              child: LayoutBuilder(
                builder: (context, constraints) => SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  padding: const EdgeInsets.symmetric(
                    horizontal: _innerGutter,
                    vertical: 2,
                  ),
                  child: ConstrainedBox(
                    constraints: BoxConstraints(
                      minWidth: (constraints.minWidth - _innerGutter * 2).clamp(
                        0.0,
                        _maxWidth,
                      ),
                    ),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      mainAxisSize: MainAxisSize.min,
                      spacing: 4,
                      children: children,
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    if (!fadesContent) return bar;
    return Stack(
      children: [
        const Positioned.fill(
          child: ShellDockFade.clearText(key: ValueKey('mail-bar-fade')),
        ),
        bar,
      ],
    );
  }
}

class MailBarButton extends StatelessWidget {
  const MailBarButton({
    required this.icon,
    required this.label,
    required this.onPressed,
    this.showLabel = true,
    this.variant = AppButtonVariant.ghost,
    this.iconColor,
    this.shortcut,
    super.key,
  });

  static const double _iconSize = 18;

  /// Layout width of the labelled button for [label] at the ambient text
  /// scale, with the gap after it.
  static double labelExtent(BuildContext context, String label) {
    final style = AppButtonStyle.resolve(
      AppTokens.of(context),
      AppButtonVariant.primary,
      AppButtonSize.normal,
      AppButtonDensity.normal,
    );
    final painter = TextPainter(
      text: TextSpan(text: label, style: style.textStyle),
      textDirection: Directionality.of(context),
      textScaler: MediaQuery.textScalerOf(context),
      maxLines: 1,
    )..layout();
    final width = painter.width;
    painter.dispose();
    return width + style.horizontalPadding * 2 + _iconSize + style.gap + 4;
  }

  final IconData icon;
  final Color? iconColor;
  final String label;
  final VoidCallback? onPressed;

  /// False renders an icon-only button named by [label].
  final bool showLabel;
  final AppButtonVariant variant;

  /// The key that runs the same command, shown in the tooltip.
  final String? shortcut;

  @override
  Widget build(BuildContext context) {
    final tooltip = shortcut == null ? label : '$label ($shortcut)';
    final glyph = Icon(icon, size: _iconSize, color: iconColor);
    if (!showLabel) {
      return AppIconButton(
        tooltip: tooltip,
        variant: variant,
        shape: AppButtonShape.circle,
        onPressed: onPressed,
        icon: glyph,
      );
    }
    return AppTooltip(
      message: tooltip,
      excludeFromSemantics: true,
      child: AppButton(
        variant: variant,
        onPressed: onPressed,
        leading: glyph,
        child: Text(label, maxLines: 1, softWrap: false),
      ),
    );
  }
}
