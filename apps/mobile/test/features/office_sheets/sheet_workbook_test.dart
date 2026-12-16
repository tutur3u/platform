import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/office_sheets/data/sheet_address.dart';
import 'package:mobile/features/office_sheets/data/sheet_workbook.dart';

Map<String, dynamic> _sheet({
  String id = 's1',
  String name = 'Sheet 1',
  Object columnCount = 26,
  Object rowCount = 1000,
  Map<String, Object?> cells = const {},
  Map<String, Object?>? literals,
  Map<String, Object?> extra = const {},
}) => {
  'id': id,
  'name': name,
  'columnCount': columnCount,
  'rowCount': rowCount,
  'cells': cells,
  if (literals != null) 'literals': literals,
  ...extra,
};

Map<String, dynamic> _content(
  List<Map<String, dynamic>> sheets, {
  String active = 's1',
}) => {'activeSheetId': active, 'sheets': sheets};

SheetWorkbook _empty() => SheetWorkbook.empty(id: 'new', name: 'Sheet 1');

SheetWorkbook? _parse(Object? content) => parseSheetWorkbook(content, _empty);

void main() {
  group('parseSheetWorkbook', () {
    test('null content starts one empty default sheet', () {
      final workbook = _parse(null)!;
      expect(workbook.sheets, hasLength(1));
      expect(workbook.activeSheetId, 'new');
      final sheet = workbook.activeSheet;
      expect(sheet.name, 'Sheet 1');
      expect(sheet.columnCount, 26);
      expect(sheet.rowCount, 1000);
      expect(sheet.cells, isEmpty);
      expect(sheet.literals, isNull);
    });

    test('round-trips content exactly, with literals and unknown keys', () {
      final content = {
        ..._content([
          _sheet(
            cells: {'A1': '42', 'A2': '=SUM(A1:A1)', 'B2': '=not a formula'},
            literals: {'B2': true},
            extra: {
              'columnWidths': {'A': 120},
              'frozen': 1,
            },
          ),
          _sheet(id: 's2', name: 'Totals', columnCount: 4, rowCount: 10),
        ], active: 's2'),
        'theme': 'dark',
      };
      // Decode from JSON so the input has the same types the API returns.
      final decoded = jsonDecode(jsonEncode(content));
      final workbook = _parse(decoded)!;
      expect(workbook.activeSheetId, 's2');
      expect(workbook.sheets.first.isLiteral(const SheetCell(1, 1)), isTrue);
      expect(workbook.toJson(), decoded);
      expect(jsonEncode(workbook.toJson()), jsonEncode(decoded));
    });

    test('accepts whole-number doubles for counts', () {
      final workbook = _parse(
        _content([_sheet(columnCount: 26.0, rowCount: 10.0)]),
      );
      expect(workbook?.activeSheet.rowCount, 10);
    });

    final invalid = <String, Object?>{
      'not a map': 'text',
      'no sheets': _content([]),
      'unknown active sheet': _content([_sheet()], active: 'nope'),
      'duplicate ids': _content([_sheet(), _sheet()]),
      'empty id': _content([_sheet(id: '')], active: ''),
      'long name': _content([_sheet(name: 'x' * 201)]),
      'zero columns': _content([_sheet(columnCount: 0)]),
      'too many columns': _content([_sheet(columnCount: 257)]),
      'too many rows': _content([_sheet(rowCount: 100001)]),
      'fractional rows': _content([_sheet(rowCount: 10.5)]),
      'lowercase key': _content([
        _sheet(cells: {'a1': '1'}),
      ]),
      'absolute key': _content([
        _sheet(cells: {r'$A$1': '1'}),
      ]),
      'key out of bounds': _content([
        _sheet(columnCount: 2, cells: {'C1': '1'}),
      ]),
      'non-string source': _content([
        _sheet(cells: {'A1': 1}),
      ]),
      'oversized cell': _content([
        _sheet(cells: {'A1': 'x' * 32768}),
      ]),
      'literal without cell': _content([
        _sheet(cells: {'A1': '1'}, literals: {'B1': true}),
      ]),
      'literal not true': _content([
        _sheet(cells: {'A1': '=1'}, literals: {'A1': false}),
      ]),
      'too many sheets': _content([
        for (var i = 0; i < 33; i++) _sheet(id: 's${i + 1}'),
      ]),
    };
    for (final MapEntry(:key, :value) in invalid.entries) {
      test('rejects $key', () => expect(_parse(value), isNull));
    }
  });

  group('hasSheetEditorSchema', () {
    test('needs sheet v1, or no schema with no content yet', () {
      bool check(String schema, int version, Object? content) =>
          hasSheetEditorSchema(
            contentSchema: schema,
            contentSchemaVersion: version,
            content: content,
          );
      expect(check('sheet', 1, {'sheets': <Object?>[]}), isTrue);
      expect(check('sheet', 2, null), isFalse);
      expect(check('slides', 1, null), isFalse);
      expect(check('', 0, null), isTrue);
      expect(check('', 0, {'sheets': <Object?>[]}), isFalse);
    });
  });

  group('edits', () {
    final base = _parse(
      _content([
        _sheet(
          cells: {'A1': '=x', 'A2': '=y', 'B1': 'keep'},
          literals: {'A1': true, 'A2': true},
        ),
      ]),
    )!;

    test('editing a cell drops only its literal mark', () {
      final next = base.setCellSource('s1', SheetCell.origin, '=1+1');
      final sheet = next.activeSheet;
      expect(sheet.cells['A1'], '=1+1');
      expect(sheet.literals, {'A2': true});
      expect(sheet.cells['B1'], 'keep');
    });

    test('clearing removes the key, and literals once none is left', () {
      final next = base
          .setCellSource('s1', SheetCell.origin, '')
          .setCellSource('s1', const SheetCell(0, 1), '');
      expect(next.activeSheet.cells, {'B1': 'keep'});
      expect(next.activeSheet.literals, isNull);
      expect(next.toJson()['sheets'], [isNot(contains('literals'))]);
    });

    test('an unchanged source or an out-of-bounds cell is a no-op', () {
      expect(
        identical(
          base.setCellSource('s1', const SheetCell(1, 0), 'keep'),
          base,
        ),
        isTrue,
      );
      expect(
        identical(base.setCellSource('s1', const SheetCell(26, 0), 'x'), base),
        isTrue,
      );
    });

    test('adding a sheet appends and activates it, up to the limit', () {
      final next = base.addSheet(
        createSheetWorksheet(id: 's2', name: 'Sheet 2'),
      );
      expect(next.sheets.map((s) => s.id), ['s1', 's2']);
      expect(next.activeSheetId, 's2');

      var full = base;
      for (var i = 2; i <= 40; i++) {
        full = full.addSheet(createSheetWorksheet(id: 's$i', name: 'S$i'));
      }
      expect(full.sheets, hasLength(SheetLimits.maxSheets));
    });
  });

  test('createSheetId makes distinct version 4 UUIDs', () {
    final ids = {for (var i = 0; i < 50; i++) createSheetId()};
    expect(ids, hasLength(50));
    final pattern = RegExp(
      r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
    );
    expect(ids.every(pattern.hasMatch), isTrue);
  });
}
