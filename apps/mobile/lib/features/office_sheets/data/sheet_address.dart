import 'package:flutter/foundation.dart';

/// Zero-based cell coordinate. [a1] is its canonical A1 key, the form the
/// workbook content stores (`B3`, never `b3` or `$B$3`).
@immutable
class SheetCell {
  const SheetCell(this.column, this.row);

  final int column;
  final int row;

  static const SheetCell origin = SheetCell(0, 0);

  String get a1 => '${sheetColumnLabel(column)}${row + 1}';

  SheetCell shift(int columns, int rows) =>
      SheetCell(column + columns, row + rows);

  /// The cell moved inside `columnCount x rowCount`.
  SheetCell clamp(int columnCount, int rowCount) =>
      SheetCell(column.clamp(0, columnCount - 1), row.clamp(0, rowCount - 1));

  @override
  bool operator ==(Object other) =>
      other is SheetCell && other.column == column && other.row == row;

  @override
  int get hashCode => Object.hash(column, row);

  @override
  String toString() => a1;
}

/// A parsed reference such as `$B$3`; the dollar marks do not change which
/// cell it names.
@immutable
class SheetAddress {
  const SheetAddress(
    this.cell, {
    this.columnAbsolute = false,
    this.rowAbsolute = false,
  });

  final SheetCell cell;
  final bool columnAbsolute;
  final bool rowAbsolute;
}

/// Largest safe integer in JavaScript, the bound the web model uses.
const int _maxSafeInteger = 9007199254740991;

/// `0 -> A`, `25 -> Z`, `26 -> AA`.
String sheetColumnLabel(int column) {
  assert(column >= 0, 'column must not be negative');
  var number = column + 1;
  final codes = <int>[];
  while (number > 0) {
    codes.add(65 + (number - 1) % 26);
    number = (number - 1) ~/ 26;
  }
  return String.fromCharCodes(codes.reversed);
}

final RegExp _columnPattern = RegExp(r'^[A-Za-z]{1,11}$');
final RegExp _rowPattern = RegExp(r'^[1-9][0-9]{0,15}$');
final RegExp _addressPattern = RegExp(
  r'^(\$?)([A-Za-z]{1,11})(\$?)([1-9][0-9]{0,15})$',
);

/// `A -> 0`, case-insensitive. Null for anything that is not 1-11 letters.
int? parseSheetColumn(String label) {
  if (!_columnPattern.hasMatch(label)) return null;
  var number = 0;
  for (final code in label.toUpperCase().codeUnits) {
    number = number * 26 + (code - 64);
    if (number > _maxSafeInteger) return null;
  }
  return number - 1;
}

int? _parseRow(String label) {
  if (!_rowPattern.hasMatch(label)) return null;
  final number = int.tryParse(label);
  if (number == null || number > _maxSafeInteger) return null;
  return number - 1;
}

/// Parses `B3`, `b3` or `$B$3`. Null when the text is not one cell.
SheetAddress? parseSheetAddress(String input) {
  final match = _addressPattern.firstMatch(input);
  if (match == null) return null;
  final column = parseSheetColumn(match.group(2)!);
  final row = _parseRow(match.group(4)!);
  if (column == null || row == null) return null;
  return SheetAddress(
    SheetCell(column, row),
    columnAbsolute: match.group(1) == r'$',
    rowAbsolute: match.group(3) == r'$',
  );
}

/// Parses a stored cell key, which must already be canonical (`B3`).
SheetCell? parseCanonicalSheetKey(String key) {
  final address = parseSheetAddress(key);
  if (address == null) return null;
  return address.cell.a1 == key ? address.cell : null;
}
