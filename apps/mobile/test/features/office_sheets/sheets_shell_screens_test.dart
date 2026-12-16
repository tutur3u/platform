import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/office_routes.dart';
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

_Repo _repo({String kind = 'sheet', int revision = 2, bool canEdit = true}) {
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
        'kind': kind,
        'title': 'Budget 2027',
        'content_schema': 'sheet',
        'content_schema_version': 1,
        'revision': revision,
        'content': _workbook,
      }),
      access: OfficeAccess(canRead: true, canEdit: canEdit, canManage: canEdit),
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
  _Repo? repo,
}) async {
  final repository = repo ?? _repo();
  await pumpScreenInShell(
    tester,
    initialLocation: location,
    surfaceSize: size,
    wrapProviders: (app) => RepaintBoundary(key: _shot, child: app),
    routes: [
      GoRoute(
        path: Routes.sheets,
        builder: (_, _) =>
            OfficeItemsPage(kind: OfficeKind.sheet, repository: repository),
      ),
      ...officeRoutes(repository: repository),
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

  group('workbook editing', () {
    const size = Size(1440, 900);

    Future<void> editHostingQ1(
      WidgetTester tester,
      String value, {
      String from = '1200',
    }) async {
      await tester.tap(find.text(from));
      await pumpScreenFrames(tester);
      await tester.enterText(find.byType(EditableText).last, value);
      await tester.testTextInput.receiveAction(TextInputAction.done);
      await pumpScreenFrames(tester);
    }

    Future<void> pressSave(WidgetTester tester) async {
      await tester.sendKeyDownEvent(LogicalKeyboardKey.metaLeft);
      await tester.sendKeyEvent(LogicalKeyboardKey.keyS);
      await tester.sendKeyUpEvent(LogicalKeyboardKey.metaLeft);
      await pumpScreenFrames(tester);
    }

    void stubSave(_Repo repo, Future<int> Function() answer) => when(
      () => repo.saveContent(
        any(),
        any(),
        content: any(named: 'content'),
        baseRevision: any(named: 'baseRevision'),
      ),
    ).thenAnswer((_) => answer());

    testWidgets('Cmd+S saves the edited cell on the loaded revision', (
      tester,
    ) async {
      final repo = _repo();
      stubSave(repo, () async => 3);
      await _pump(
        tester,
        location: Routes.sheetWorkbookPath('w1'),
        size: size,
        repo: repo,
      );

      await editHostingQ1(tester, '1500');
      expect(find.text('Unsaved changes'), findsOneWidget);
      expect(find.text('2300'), findsOneWidget);

      await pressSave(tester);
      final content =
          verify(
                () => repo.saveContent(
                  screenTestWorkspace.id,
                  'w1',
                  content: captureAny(named: 'content'),
                  baseRevision: 2,
                ),
              ).captured.single
              as Map<String, Object?>;
      final sheets = content['sheets']! as List<Object?>;
      final cells = (sheets.first! as Map<String, Object?>)['cells']! as Map;
      expect(cells['B2'], '1500');
      expect(find.text('Saved'), findsOneWidget);
    });

    testWidgets('a conflict keeps the draft until the user reloads', (
      tester,
    ) async {
      final repo = _repo();
      stubSave(repo, () async => throw const OfficeRevisionConflict());
      await _pump(
        tester,
        location: Routes.sheetWorkbookPath('w1'),
        size: size,
        repo: repo,
      );

      await editHostingQ1(tester, '1500');
      await pressSave(tester);
      await tester.tap(find.text('Cancel'));
      await pumpScreenFrames(tester);
      expect(find.text('2300'), findsOneWidget);
      expect(find.text('Could not save'), findsOneWidget);

      await editHostingQ1(tester, '1600', from: '1500');
      expect(find.text('Unsaved changes'), findsOneWidget);

      await pressSave(tester);
      await tester.tap(find.text('Open latest version'));
      await pumpScreenFrames(tester);
      expect(find.text('2000'), findsOneWidget);
      expect(find.text('Saved'), findsOneWidget);
      verify(() => repo.getItem(any(), any())).called(2);
    });

    for (final (name, repo) in [
      ('without edit access', () => _repo(canEdit: false)),
      ('on revision 0', () => _repo(revision: 0)),
    ]) {
      testWidgets('opens read only $name', (tester) async {
        final repository = repo();
        await _pump(
          tester,
          location: Routes.sheetWorkbookPath('w1'),
          size: size,
          repo: repository,
        );

        expect(find.text('Read only'), findsOneWidget);
        await pressSave(tester);
        verifyNever(
          () => repository.saveContent(
            any(),
            any(),
            content: any(named: 'content'),
            baseRevision: any(named: 'baseRevision'),
          ),
        );
      });
    }

    testWidgets('an item of another kind does not open', (tester) async {
      await _pump(
        tester,
        location: Routes.sheetWorkbookPath('w1'),
        size: size,
        repo: _repo(kind: 'folder'),
      );

      expect(find.text('This file cannot be opened'), findsOneWidget);
      expect(find.text('Hosting'), findsNothing);
    });

    testWidgets('leaving with unsaved edits asks first', (tester) async {
      await _pump(tester, location: Routes.sheetWorkbookPath('w1'), size: size);
      await editHostingQ1(tester, '1500');
      void leave() => GoRouter.of(
        tester.element(find.byType(SheetsWorkbookPage)),
      ).go(Routes.sheets);

      leave();
      await pumpScreenFrames(tester);
      expect(find.text('Discard unsaved changes?'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await pumpScreenFrames(tester);
      expect(find.byType(SheetsWorkbookPage), findsOneWidget);

      leave();
      await pumpScreenFrames(tester);
      await tester.tap(find.text('Discard'));
      await pumpScreenFrames(tester, count: 20);
      expect(find.byType(SheetsWorkbookPage), findsNothing);
      expect(find.text('Hiring plan'), findsOneWidget);
    });
  });
}
