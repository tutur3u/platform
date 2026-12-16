import 'package:flutter/widgets.dart';

/// Metrics of one type role. [lineHeight] is in logical pixels and
/// [tracking] in em, as in `sorbet-tokens.json`; null [lineHeight] keeps the
/// font's natural line height.
@immutable
class AppTypeRole {
  const AppTypeRole(
    this.size, {
    this.weight = FontWeight.w400,
    this.lineHeight,
    this.tracking = 0,
    this.mono = false,
    this.tabular = false,
  });

  final double size;
  final FontWeight weight;
  final double? lineHeight;
  final double tracking;

  /// Set in the mono family when the design has one.
  final bool mono;

  /// Tabular figures, for times, counts and amounts.
  final bool tabular;
}

/// Semantic type roles. Components read these instead of picking sizes, so
/// each design sets its metrics in one place.
///
/// [classic] reproduces the metrics the components use in the classic
/// design. [sorbet] and [sorbetWeb] carry Sorbet as tuturuuu.com renders it.
/// The contract `type.styles` in `sorbet-tokens.json` set family, tracking,
/// mono and tabular figures; sizes and weights follow the Tailwind utilities
/// the web components paint (`text-sm`, `font-medium`, `font-semibold`).
@immutable
class AppTypeScale {
  const AppTypeScale({
    required this.display,
    required this.title,
    required this.heading,
    required this.bodyLg,
    required this.body,
    required this.bodySm,
    required this.ui,
    required this.uiSm,
    required this.uiCompact,
    required this.caption,
    required this.overline,
    required this.numeric,
  });

  static const classic = AppTypeScale(
    display: AppTypeRole(30, weight: FontWeight.w600),
    title: AppTypeRole(18, weight: FontWeight.w600),
    heading: AppTypeRole(16, weight: FontWeight.w600),
    bodyLg: AppTypeRole(18),
    body: AppTypeRole(16),
    bodySm: AppTypeRole(14),
    ui: AppTypeRole(14, weight: FontWeight.w500),
    uiSm: AppTypeRole(12, weight: FontWeight.w500),
    uiCompact: AppTypeRole(14),
    caption: AppTypeRole(12, weight: FontWeight.w600),
    overline: AppTypeRole(12, weight: FontWeight.w600, tracking: 0.05),
    numeric: AppTypeRole(12, tabular: true),
  );

  /// Sorbet on phones. The roles match [sorbetWeb] except [body], which
  /// stays 16px: the web's inputs are `text-base md:text-sm`, so fields and
  /// paragraphs read at 16px below the `md` breakpoint, where a smaller
  /// focused field also makes mobile browsers zoom. Touch targets come from
  /// row and control heights, never from type size, so no other role keeps
  /// a larger phone size.
  static const sorbet = AppTypeScale(
    display: _webDisplay,
    title: _webTitle,
    heading: _webHeading,
    bodyLg: _webBodyLg,
    body: AppTypeRole(16, lineHeight: 24),
    bodySm: _webBodySm,
    ui: _webUi,
    uiSm: _webUiSm,
    uiCompact: _webUiSm,
    caption: _webCaption,
    overline: _webOverline,
    numeric: _webNumeric,
  );

  /// Sorbet at tablet and desktop widths, as tuturuuu.com paints it. On the
  /// web, Sorbet remaps colours, corners and shadows, while component text
  /// keeps the Tailwind utilities, so these roles carry those metrics: 14px
  /// body and controls at weight 500, 12px captions and semibold headings.
  static const sorbetWeb = AppTypeScale(
    display: _webDisplay,
    title: _webTitle,
    heading: _webHeading,
    bodyLg: _webBodyLg,
    body: AppTypeRole(14, lineHeight: 20),
    bodySm: _webBodySm,
    ui: _webUi,
    uiSm: _webUiSm,
    uiCompact: _webUiSm,
    caption: _webCaption,
    overline: _webOverline,
    numeric: _webNumeric,
  );

  // Tailwind metrics shared by both Sorbet scales.
  static const _webDisplay = AppTypeRole(
    30,
    weight: FontWeight.w700,
    lineHeight: 36,
    tracking: -0.025,
  );
  static const _webTitle = AppTypeRole(
    20,
    weight: FontWeight.w600,
    lineHeight: 28,
    tracking: -0.01,
  );
  static const _webHeading = AppTypeRole(
    16,
    weight: FontWeight.w600,
    lineHeight: 24,
  );
  static const _webBodyLg = AppTypeRole(16, lineHeight: 24);
  static const _webBodySm = AppTypeRole(13, lineHeight: 20);
  static const _webUi = AppTypeRole(
    14,
    weight: FontWeight.w500,
    lineHeight: 20,
  );
  static const _webUiSm = AppTypeRole(
    13,
    weight: FontWeight.w500,
    lineHeight: 18,
  );
  static const _webCaption = AppTypeRole(
    12,
    weight: FontWeight.w500,
    lineHeight: 16,
  );
  static const _webOverline = AppTypeRole(
    11,
    lineHeight: 16,
    tracking: 0.12,
    mono: true,
  );
  static const _webNumeric = AppTypeRole(
    12,
    lineHeight: 16,
    mono: true,
    tabular: true,
  );

  /// Auth and onboarding titles (`display-lg`).
  final AppTypeRole display;

  /// Top bar, sheet and detail titles.
  final AppTypeRole title;

  /// Section, sheet and modal headers.
  final AppTypeRole heading;
  final AppTypeRole bodyLg;

  /// Paragraphs, row labels and inputs.
  final AppTypeRole body;

  /// Secondary row lines, field labels and helper text.
  final AppTypeRole bodySm;

  /// Buttons and row values.
  final AppTypeRole ui;

  /// Small buttons.
  final AppTypeRole uiSm;

  /// Chips and segmented controls.
  final AppTypeRole uiCompact;

  /// Badges and captions under amounts (contract `small`).
  final AppTypeRole caption;

  /// Section overlines and dates (contract `label`). Callers pass the text
  /// in upper case; a style cannot transform case.
  final AppTypeRole overline;

  /// Times, counts and amounts in rows.
  final AppTypeRole numeric;
}
