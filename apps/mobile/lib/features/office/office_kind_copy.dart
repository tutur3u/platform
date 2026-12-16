import 'package:flutter/widgets.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/office/office_item.dart';
import 'package:mobile/l10n/l10n.dart';

/// Per-kind copy, icon and routes, so one list screen serves Slides and
/// Sheets.
class OfficeKindCopy {
  const OfficeKindCopy._(this.kind);

  factory OfficeKindCopy.of(OfficeKind kind) => OfficeKindCopy._(kind);

  final OfficeKind kind;

  bool get isSlides => kind == OfficeKind.slides;

  IconData get icon =>
      isSlides ? LucideIcons.presentation : LucideIcons.fileSpreadsheet;

  String get root => isSlides ? Routes.slides : Routes.sheets;

  String itemPath(String id) =>
      isSlides ? Routes.slideDeckPath(id) : Routes.sheetWorkbookPath(id);

  String title(AppLocalizations l10n) =>
      isSlides ? l10n.officeSlidesTitle : l10n.officeSheetsTitle;

  String newLabel(AppLocalizations l10n) =>
      isSlides ? l10n.officeSlidesNew : l10n.officeSheetsNew;

  String allLabel(AppLocalizations l10n) =>
      isSlides ? l10n.officeSlidesAll : l10n.officeSheetsAll;

  String emptyTitle(AppLocalizations l10n) =>
      isSlides ? l10n.officeSlidesEmptyTitle : l10n.officeSheetsEmptyTitle;

  String emptyDescription(AppLocalizations l10n) => isSlides
      ? l10n.officeSlidesEmptyDescription
      : l10n.officeSheetsEmptyDescription;

  String moreLabel(AppLocalizations l10n) =>
      isSlides ? l10n.officeSlidesMore : l10n.officeSheetsMore;

  String searchHint(AppLocalizations l10n) =>
      isSlides ? l10n.officeSlidesSearchHint : l10n.officeSheetsSearchHint;

  String titlePlaceholder(AppLocalizations l10n) => isSlides
      ? l10n.officeSlidesTitlePlaceholder
      : l10n.officeSheetsTitlePlaceholder;
}
