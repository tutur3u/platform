import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/office_sheets/data/sheet_address.dart';
import 'package:mobile/features/office_sheets/data/sheet_editor_controller.dart';
import 'package:mobile/features/office_sheets/data/sheet_formula.dart';
import 'package:mobile/features/office_sheets/data/sheet_workbook.dart';

SheetEditorController _controller({bool readOnly = false}) =>
    SheetEditorController(
      const SheetWorkbook(
        sheets: [
          SheetWorksheet(
            id: 's1',
            name: 'Sheet 1',
            columnCount: 3,
            rowCount: 3,
            cells: {'A1': '2', 'B1': '=x'},
            literals: {'B1': true},
          ),
        ],
        activeSheetId: 's1',
      ),
      readOnly: readOnly,
    );

void main() {
  test('a formula-bar edit commits, moves and recomputes', () {
    final book = _controller()..select(const SheetCell(0, 1));
    expect(book.dirty, isFalse);
    book.changeDraft('=A1*3');
    expect(book.dirty, isTrue);
    expect(book.formulaText, '=A1*3');
    book.commit(SheetMove.down);
    expect(book.selection, const SheetCell(0, 2));
    expect(book.workbook.activeSheet.cells['A2'], '=A1*3');
    expect(
      book.display(const SheetCell(0, 1)),
      const SheetCellDisplay(SheetDisplayKind.number, '6'),
    );
  });

  test('editing a literal cell drops its mark; others keep theirs', () {
    final book = _controller()
      ..select(const SheetCell(1, 0))
      ..beginEdit(origin: SheetEditOrigin.cell, initial: '=A1+1')
      ..commit(SheetMove.none);
    expect(book.workbook.activeSheet.literals, isNull);
    expect(
      book.display(const SheetCell(1, 0)),
      const SheetCellDisplay(SheetDisplayKind.number, '3'),
    );
  });

  test('cancel discards the draft; clear removes the cell', () {
    final book = _controller()
      ..beginEdit(origin: SheetEditOrigin.formula, initial: '99')
      ..cancel();
    expect(book.workbook.activeSheet.cells['A1'], '2');
    expect(book.dirty, isFalse);
    book.clearSelection();
    expect(book.workbook.activeSheet.cells.containsKey('A1'), isFalse);
    expect(book.dirty, isTrue);
  });

  test('selection is clamped and moves commit pending edits', () {
    final book = _controller()..moveBy(-1, -1);
    expect(book.selection, SheetCell.origin);
    book
      ..changeDraft('5')
      ..moveBy(5, 5);
    expect(book.selection, const SheetCell(2, 2));
    expect(book.workbook.activeSheet.cells['A1'], '5');
  });

  test('adding a sheet activates it; switching tabs alone stays clean', () {
    final book = _controller()..addSheet('Sheet 2');
    expect(book.workbook.sheets, hasLength(2));
    expect(book.sheet.name, 'Sheet 2');
    book.markSaved(book.changeCount);
    book.selectSheet('s1');
    expect(book.workbook.activeSheetId, 's1');
    expect(book.dirty, isFalse);
  });

  test('a save marks only the changes it carried as saved', () {
    final book = _controller()..changeDraft('7');
    final snapshot = book.snapshot();
    final carried = book.changeCount;
    expect(snapshot.activeSheet.cells['A1'], '7');
    book
      ..changeDraft('8')
      ..commit(SheetMove.none)
      ..markSaved(carried);
    expect(book.dirty, isTrue);
  });

  test('read-only controllers ignore edits', () {
    final book = _controller(readOnly: true)
      ..changeDraft('1')
      ..clearSelection()
      ..addSheet('Sheet 2');
    expect(book.workbook.activeSheet.cells['A1'], '2');
    expect(book.workbook.sheets, hasLength(1));
    expect(book.dirty, isFalse);
  });
}
