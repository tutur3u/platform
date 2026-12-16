import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/office_sheets/data/sheet_address.dart';
import 'package:mobile/features/office_sheets/data/sheet_editor_controller.dart';
import 'package:mobile/features/office_sheets/data/sheet_workbook.dart';
import 'package:mobile/features/office_sheets/view/sheet_workbook_editor.dart';

import '../../helpers/helpers.dart';

SheetEditorController _controller({
  bool readOnly = false,
  Map<String, String> extra = const {},
}) => SheetEditorController(
  SheetWorkbook(
    sheets: [
      SheetWorksheet(
        id: 's1',
        name: 'Budget',
        columnCount: 26,
        rowCount: 1000,
        cells: {'A1': '3.5', 'A2': '4.5', 'B1': '=SUM(A1:A2)*100', ...extra},
      ),
    ],
    activeSheetId: 's1',
  ),
  readOnly: readOnly,
);

Future<void> _pump(WidgetTester tester, SheetEditorController book) async {
  tester.view.physicalSize = const Size(1200, 800);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpApp(Scaffold(body: SheetWorkbookEditor(controller: book)));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('renders headers and computed values', (tester) async {
    final book = _controller();
    addTearDown(book.dispose);
    await _pump(tester, book);

    expect(find.text('800'), findsOneWidget);
    expect(find.text('B'), findsOneWidget);
    expect(find.text('12'), findsOneWidget);
    expect(find.text('Budget'), findsOneWidget);
  });

  testWidgets('a function the web refuses leaves every formula as typed', (
    tester,
  ) async {
    // The web engine skips the whole workbook in that case, so the mobile
    // grid never shows a value the web would not.
    final book = _controller(extra: const {'C1': '=VLOOKUP(1,A1:A2,1)'});
    addTearDown(book.dispose);
    await _pump(tester, book);

    expect(find.text('=VLOOKUP(1,A1:A2,1)'), findsOneWidget);
    expect(find.text('=SUM(A1:A2)*100'), findsOneWidget);
    expect(find.text('800'), findsNothing);
  });

  testWidgets('tapping selects a cell and the formula bar edits it', (
    tester,
  ) async {
    final book = _controller();
    addTearDown(book.dispose);
    await _pump(tester, book);

    await tester.tap(find.text('800'));
    await tester.pumpAndSettle();
    expect(book.selection, const SheetCell(1, 0));
    expect(find.text('=SUM(A1:A2)*100'), findsOneWidget);

    await tester.tap(find.text('3.5'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(EditableText), '5.5');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();

    expect(book.workbook.activeSheet.cells['A1'], '5.5');
    expect(book.selection, const SheetCell(0, 1));
    expect(find.text('1000'), findsOneWidget);
  });

  testWidgets('adds a sheet tab when editable', (tester) async {
    final book = _controller();
    addTearDown(book.dispose);
    await _pump(tester, book);

    await tester.tap(find.byTooltip('Add sheet'));
    await tester.pumpAndSettle();
    expect(find.text('Sheet 2'), findsOneWidget);
    expect(book.sheet.name, 'Sheet 2');
  });

  testWidgets('read-only workbooks have no add-sheet button', (tester) async {
    final book = _controller(readOnly: true);
    addTearDown(book.dispose);
    await _pump(tester, book);

    expect(find.byTooltip('Add sheet'), findsNothing);
    expect(find.text('800'), findsOneWidget);
  });
}
