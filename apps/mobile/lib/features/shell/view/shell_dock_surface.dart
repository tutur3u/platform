import 'package:flutter/material.dart';
import 'package:mobile/core/layout/page_insets.dart';
import 'package:mobile/core/theme/appearance/appearance_scope.dart';
import 'package:mobile/core/ui/tokens/app_tokens.dart';
import 'package:mobile/features/shell/view/shell_chrome_style.dart';

/// Shared material of the floating dock, the navigation rail and the dock's
/// composers: a solid `roles.dockSurface` pill with the floating shadow and
/// an edge hairline (a plain outline in classic). `mobile.dockBlur` is 0, so
/// nothing behind it is blurred.
class ShellDockSurface extends StatelessWidget {
  const ShellDockSurface({required this.child, super.key});
  final Widget child;

  /// Fully rounded at the dock's height; taller content keeps the same
  /// corners rather than turning into a stadium.
  static const double radius = ShellDockMetrics.height / 2;

  static final BorderRadius innerBorderRadius = BorderRadius.circular(
    AppShapes.inset(radius, ShellDockMetrics.padding),
  );

  /// Width of the edge, which insets the content on every side.
  static const double edge = 1;
  static const double contentHeight = ShellDockMetrics.height - edge * 2;

  @override
  Widget build(BuildContext context) {
    final style = ShellChromeStyle.of(context);
    final shape = BorderRadius.circular(radius);
    return DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: shape,
        boxShadow: style.floatingShadow,
      ),
      child: ClipRRect(
        borderRadius: shape,
        child: Container(
          decoration: BoxDecoration(
            color: style.dockSurface,
            borderRadius: shape,
            border: Border.all(color: style.floatingOutline),
          ),
          child: Material(color: Colors.transparent, child: child),
        ),
      ),
    );
  }
}

/// Fades content into the page behind the dock: transparent at the top,
/// 55% of [color] from [ShellDockMetrics.dockFadeHeight] down.
class ShellDockFade extends StatelessWidget {
  const ShellDockFade({required Color this.color, super.key});

  /// For text that scrolls behind a bar of commands: a taller fade that ends
  /// in the solid page, so no text shows between or below the buttons. Taps
  /// where the text is mostly hidden go nowhere, so a near miss never opens a
  /// link the reader cannot see; drags still scroll the page.
  const ShellDockFade.clearText({super.key}) : color = null;

  /// Null in [ShellDockFade.clearText], which takes the page's own colour.
  final Color? color;

  /// How far a [ShellDockFade.clearText] reaches above the bar.
  static const double textFadeHeight = 24;

  /// What the shell paints behind a routed page. Over an ambient background,
  /// which no single colour matches, the shell's page colour stands in.
  static Color _pageColor(BuildContext context) =>
      AppearanceScope.hasAmbientBackground(context)
      ? ShellChromeStyle.of(context).page
      : AppTokens.of(context).colorScheme.background;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      final height = constraints.maxHeight;
      final fade = color == null
          ? textFadeHeight
          : ShellDockMetrics.dockFadeHeight;
      final stop = height <= 0 ? 0.0 : (fade / height).clamp(0.0, 1.0);
      final page = color ?? _pageColor(context);
      final veil = page.withValues(alpha: color == null ? 1 : 0.55);
      final gradient = IgnorePointer(
        child: DecoratedBox(
          decoration: BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topCenter,
              end: Alignment.bottomCenter,
              colors: [page.withValues(alpha: 0), veil, veil],
              stops: [0, stop, 1],
            ),
          ),
        ),
      );
      if (color != null) return gradient;
      return Stack(
        fit: StackFit.expand,
        children: [
          gradient,
          Padding(
            padding: const EdgeInsets.only(top: textFadeHeight / 2),
            child: GestureDetector(
              // Translucent, so the page below still competes for a drag.
              behavior: HitTestBehavior.translucent,
              excludeFromSemantics: true,
              onTap: () {},
              onLongPress: () {},
            ),
          ),
        ],
      );
    },
  );
}
