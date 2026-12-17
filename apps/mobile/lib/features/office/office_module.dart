import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/office/office_item.dart';
import 'package:mobile/features/apps/app_launch_guard.dart';
import 'package:mobile/features/apps/models/app_module.dart';
import 'package:mobile/features/office/view/office_items_page.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/l10n/l10n.dart';

/// Slides: Markdown decks served by the Office API, as on the web Slides app.
const slidesModule = AppModule(
  id: 'slides',
  route: Routes.slides,
  icon: LucideIcons.presentation,
  labelBuilder: _slidesLabel,
  pageBuilder: _slidesPage,
  isVisible: _slidesVisible,
  miniAppNavItems: [
    MiniAppNavItem(
      id: 'slides_home',
      route: Routes.slides,
      icon: LucideIcons.presentation,
      labelBuilder: _slidesLabel,
    ),
  ],
);

/// Sheets: workbooks served by the Office API, as on the web Sheets app.
const sheetsModule = AppModule(
  id: 'sheets',
  route: Routes.sheets,
  icon: LucideIcons.fileSpreadsheet,
  labelBuilder: _sheetsLabel,
  pageBuilder: _sheetsPage,
  isVisible: _sheetsVisible,
  miniAppNavItems: [
    MiniAppNavItem(
      id: 'sheets_home',
      route: Routes.sheets,
      icon: LucideIcons.fileSpreadsheet,
      labelBuilder: _sheetsLabel,
    ),
  ],
);

String _slidesLabel(AppLocalizations l10n) => l10n.officeSlidesTitle;
String _sheetsLabel(AppLocalizations l10n) => l10n.officeSheetsTitle;

Widget _slidesPage(BuildContext context) =>
    const OfficeItemsPage(key: ValueKey('slides'), kind: OfficeKind.slides);
Widget _sheetsPage(BuildContext context) =>
    const OfficeItemsPage(key: ValueKey('sheets'), kind: OfficeKind.sheet);

/// Workspaces can hide a module like any other app; whether the Office kind
/// is enabled is answered by the API when the list opens.
bool _visible(BuildContext context, String id, {required bool listen}) {
  bool shows(WorkspaceCubit? cubit) => workspaceShowsModule(cubit, id);
  return listen
      ? context.select<WorkspaceCubit?, bool>(shows)
      : shows(context.read<WorkspaceCubit?>());
}

bool _slidesVisible(BuildContext context, {bool listen = true}) =>
    _visible(context, 'slides', listen: listen);
bool _sheetsVisible(BuildContext context, {bool listen = true}) =>
    _visible(context, 'sheets', listen: listen);
