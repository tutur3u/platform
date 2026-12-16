import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/data/repositories/office_repository.dart';
import 'package:mobile/features/office/view/office_editor_status.dart';
import 'package:mobile/features/office_sheets/view/sheets_workbook_page.dart';
import 'package:mobile/features/office_slides/view/slides_deck_page.dart';

/// Deck and workbook editors, pushed above the Slides and Sheets lists. Each
/// asks before leaving with unsaved changes.
List<GoRoute> officeRoutes({OfficeRepository? repository}) => [
  GoRoute(
    path: Routes.slideDeck,
    redirect: (_, state) =>
        (state.pathParameters['itemId'] ?? '').isEmpty ? Routes.slides : null,
    builder: (_, state) => SlidesDeckPage(
      itemId: state.pathParameters['itemId']!,
      repository: repository,
    ),
    onExit: (_, _) => OfficeUnsavedGuard.confirmLeave(),
  ),
  GoRoute(
    path: Routes.sheetWorkbook,
    redirect: (_, state) =>
        (state.pathParameters['itemId'] ?? '').isEmpty ? Routes.sheets : null,
    builder: (_, state) => SheetsWorkbookPage(
      itemId: state.pathParameters['itemId']!,
      repository: repository,
    ),
    onExit: (_, _) => OfficeUnsavedGuard.confirmLeave(),
  ),
];
