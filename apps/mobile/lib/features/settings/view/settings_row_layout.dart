import 'package:flutter/widgets.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/theme/appearance/appearance_scope.dart';
import 'package:mobile/core/ui/tokens/app_tokens.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

/// Settings row geometry, expressed in the design foundation's tokens.
abstract final class SettingsRowLayout {
  /// Horizontal padding inside a grouped card.
  static const double inset = AppLayout.rowHorizontalPadding;

  /// Leading icon tile: a rounded square on the muted surface.
  static const double iconWidth = 32;
  static const double iconSize = 18;
  static const double textGap = 14;
  static const double actionWidth = 44;
  static const double minHeight = AppLayout.rowMinHeight;

  /// Captions sit just inside the card edge.
  static const double captionInset = 4;
  static const double cardRadius = 18;
  static const double groupGap = AppSpacing.lg;

  /// Row minimum height: compact 44dp on desktop/rail, 52dp on touch phones.
  static double minHeightFor(BuildContext context) =>
      (MediaQuery.maybeSizeOf(context)?.width ?? 0) >=
          AppLayout.navigationRailMinWidth
      ? 44
      : 52;

  /// Grouped card radius following the active theme's Sorbet/classic shape.
  static double cardRadiusFor(BuildContext context) =>
      AppTokens.of(context).shapes.card;

  /// Inset dividers align with the title column, not the icon.
  static const double textColumn = inset + iconWidth + textGap;

  /// Page padding for settings lists: the foundation's page top gap, and the
  /// shell's dock clearance (published as `MediaQuery.padding.bottom`) plus
  /// the standard scroll end gap, so the last row always clears the dock.
  static EdgeInsets scrollPadding(BuildContext context, double horizontal) =>
      EdgeInsets.fromLTRB(
        horizontal,
        AppLayout.pageTop,
        horizontal,
        MediaQuery.viewInsetsOf(context).bottom.clamp(
              MediaQuery.paddingOf(context).bottom,
              double.infinity,
            ) +
            AppLayout.scrollEndGap,
      );

  /// Single-line width of [text] as rendered here: the inherited text style
  /// (font family) merged with [style], at the current text scale.
  static double textWidth(BuildContext context, String text, TextStyle style) {
    final painter = TextPainter(
      text: TextSpan(
        text: text,
        style: DefaultTextStyle.of(context).style.merge(style),
      ),
      textDirection: Directionality.of(context),
      textScaler: MediaQuery.textScalerOf(context),
      maxLines: 1,
    )..layout();
    final width = painter.width;
    painter.dispose();
    return width;
  }

  /// Fill for grouped settings cards. Solid pages use the theme card (white
  /// over the grouped page in light themes); ambient pages get the
  /// translucent appearance card.
  static Color groupFill(BuildContext context) {
    final c = AppTokens.of(context).colorScheme;
    if (AppearanceScope.hasAmbientBackground(context)) {
      return AppearanceScope.surfaceColor(context, c.card);
    }
    return _solidFill(c.card, c.background, c.foreground, c.brightness);
  }

  /// The theme card, or a quiet tonal lift when the card matches the page.
  static Color solidGroupFill(shad.ColorScheme scheme) => _solidFill(
    scheme.card,
    scheme.background,
    scheme.foreground,
    scheme.brightness,
  );

  static Color _solidFill(
    Color card,
    Color background,
    Color foreground,
    Brightness brightness,
  ) => card != background
      ? card
      : Color.lerp(
          background,
          foreground,
          brightness == Brightness.dark ? 0.08 : 0.04,
        )!;
}
