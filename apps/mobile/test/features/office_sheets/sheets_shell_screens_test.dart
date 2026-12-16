import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/data/models/office/office_item.dart';
import 'package:mobile/data/repositories/office_repository.dart';
import 'package:mobile/features/office/view/office_items_page.dart';
import 'package:mobile/features/office_sheets/view/sheets_workbook_page.dart';
import 'package:mocktail/mocktail.dart';

import '../../helpers/design_render_harness.dart';
import '../../helpers/mobile_screen_test_harness.dart';

class _Repo extends Mock implements OfficeRepository {}

const ValueKey<String> _shot = ValueKey('sheets-shot');

const Map<String, Object?> _workbook = {
  'activeSheetId': 's1',
  'sheets': [
    {
      'id': 's1',
      'name': 'Budget',
      'columnCount': 26,
      'rowCount': 100,
      'cells': {
        'A1': 'Item',
        'B1': 'Q1',
        'C1': 'Q2',
        'A2': 'Hosting',
        'B2': '1200',
        'C2': '1350',
        'A3': 'Design',
        'B3': '800',
        'C3': '700',
        'A4': 'Total',
        'B4': '=SUM(B2:B3)',
        'C4': '=SUM(C2:C3)',
      },
    },
    {
      'id': 's2',
      'name': 'Notes',
      'columnCount': 26,
      'rowCount': 100,
      'cells': <String, String>{},
    },
  ],
};

OfficeItem _item(String id, String title, DateTime updatedAt) => OfficeItem(
  id: id,
  wsId: screenTestWorkspace.id,
  kind: 'sheet',
  title: title,
  contentSchema: 'sheet',
  contentSchemaVersion: 1,
  revision: 2,
  visibility: 'workspace',
  updatedAt: updatedAt,
);

_Repo _repo() {
  final repo = _Repo();
  final now = DateTime.now();
  when(() => repo.context(any(), any())).thenAnswer(
    (_) async => const OfficeContext(available: true, canCreate: true),
  );
  when(
    () => repo.listItems(
      any(),
      any(),
      query: any(named: 'query'),
      cursor: any(named: 'cursor'),
    ),
  ).thenAnswer(
    (_) async => OfficeItemsResult(
      items: [
        _item('w1', 'Budget 2027', now.subtract(const Duration(minutes: 20))),
        _item('w2', 'Hiring plan', now.subtract(const Duration(days: 2))),
      ],
    ),
  );
  when(() => repo.getItem(any(), any())).thenAnswer(
    (_) async => OfficeItemDetail(
      item: OfficeItem.fromJson({
        'id': 'w1',
        'ws_id': screenTestWorkspace.id,
        'kind': 'sheet',
        'title': 'Budget 2027',
        'content_schema': 'sheet',
        'content_schema_version': 1,
        'revision': 2,
        'content': _workbook,
      }),
      access: const OfficeAccess(canRead: true, canEdit: true, canManage: true),
    ),
  );
  return repo;
}

Future<void> _capture(WidgetTester tester, String name) async {
  final output = DesignRender.outputDir;
  if (output == null) return;
  await tester.runAsync(() async {
    final boundary = tester.renderObject<RenderRepaintBoundary>(
      find.byKey(_shot),
    );
    final image = await boundary.toImage(pixelRatio: 2);
    final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
    final file = File('$output/$name.png');
    await file.parent.create(recursive: true);
    await file.writeAsBytes(bytes!.buffer.asUint8List());
  });
}

Future<void> _pump(
  WidgetTester tester, {
  required String location,
  required Size size,
}) async {
  final repo = _repo();
  await pumpScreenInShell(
    tester,
    initialLocation: location,
    surfaceSize: size,
    wrapProviders: (app) => RepaintBoundary(key: _shot, child: app),
    routes: [
      GoRoute(
        path: Routes.sheets,
        builder: (_, _) =>
            OfficeItemsPage(kind: OfficeKind.sheet, repository: repo),
      ),
      GoRoute(
        path: Routes.sheetWorkbook,
        builder: (_, state) => SheetsWorkbookPage(
          itemId: state.pathParameters['itemId']!,
          repository: repo,
        ),
      ),
    ],
  );
  await pumpScreenFrames(tester, count: 20);
}

void main() {
  setUpAll(() async {
    await initScreenTestSupabase();
    registerFallbackValue(OfficeKind.sheet);
    await DesignRender.loadFonts();
  });

  for (final (name, size) in [
    ('desktop', const Size(1440, 900)),
    ('phone', standardPhoneSize),
  ]) {
    testWidgets('Sheets list shows workbooks by recency ($name)', (
      tester,
    ) async {
      await _pump(tester, location: Routes.sheets, size: size);

      expect(find.text('Budget 2027'), findsOneWidget);
      expect(find.text('Hiring plan'), findsOneWidget);
      await _capture(tester, 'sheets-list-$name');
    });

    testWidgets('workbook shows computed totals and sheet tabs ($name)', (
      tester,
    ) async {
      await _pump(tester, location: Routes.sheetWorkbookPath('w1'), size: size);

      expect(find.text('Hosting'), findsOneWidget);
      expect(find.text('2000'), findsOneWidget);
      expect(find.text('2050'), findsOneWidget);
      expect(find.text('Notes'), findsWidgets);
      await _capture(tester, 'sheets-workbook-$name');
    });
  }
}
