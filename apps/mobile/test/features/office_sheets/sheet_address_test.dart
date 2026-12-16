import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/office_sheets/data/sheet_address.dart';

void main() {
  group('sheetColumnLabel', () {
    test('labels columns like a spreadsheet', () {
      expect(sheetColumnLabel(0), 'A');
      expect(sheetColumnLabel(25), 'Z');
      expect(sheetColumnLabel(26), 'AA');
      expect(sheetColumnLabel(51), 'AZ');
      expect(sheetColumnLabel(52), 'BA');
      expect(sheetColumnLabel(255), 'IV');
      expect(sheetColumnLabel(701), 'ZZ');
      expect(sheetColumnLabel(702), 'AAA');
    });

    test('round-trips through parseSheetColumn', () {
      for (var column = 0; column < 1000; column++) {
        expect(parseSheetColumn(sheetColumnLabel(column)), column);
      }
      expect(parseSheetColumn('iv'), 255);
      expect(parseSheetColumn('A1'), isNull);
      expect(parseSheetColumn(''), isNull);
    });
  });

  group('parseSheetAddress', () {
    test('reads relative, absolute and lowercase references', () {
      final plain = parseSheetAddress('B3')!;
      expect(plain.cell, const SheetCell(1, 2));
      expect(plain.columnAbsolute, isFalse);

      final absolute = parseSheetAddress(r'$C$10')!;
      expect(absolute.cell, const SheetCell(2, 9));
      expect(absolute.columnAbsolute, isTrue);
      expect(absolute.rowAbsolute, isTrue);

      expect(parseSheetAddress('aa1')!.cell, const SheetCell(26, 0));
    });

    test('rejects anything that is not one cell', () {
      for (final input in ['A0', 'A01', '1A', 'A', '12', 'A1:B2', ' A1', '']) {
        expect(parseSheetAddress(input), isNull, reason: input);
      }
    });
  });

  test('canonical keys must already be in stored form', () {
    expect(parseCanonicalSheetKey('B3'), const SheetCell(1, 2));
    expect(parseCanonicalSheetKey('b3'), isNull);
    expect(parseCanonicalSheetKey(r'$B$3'), isNull);
    expect(const SheetCell(27, 99).a1, 'AB100');
  });

  test('clamp keeps a moved cell inside the sheet', () {
    expect(const SheetCell(-1, -4).clamp(26, 1000), SheetCell.origin);
    expect(const SheetCell(30, 1200).clamp(26, 1000), const SheetCell(25, 999));
  });
}
