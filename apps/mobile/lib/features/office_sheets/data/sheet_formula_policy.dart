import 'package:mobile/features/office_sheets/data/sheet_address.dart';
import 'package:mobile/features/office_sheets/data/sheet_workbook.dart';

/// Bounds the web formula engine accepts (`FORMULA_LIMITS` in
/// `office-sheets-core/formula-policy.ts`). When a workbook exceeds any of
/// them the web calculates nothing and shows every formula as typed, so the
/// mobile editor does the same instead of showing values the web never does.
abstract final class SheetFormulaLimits {
  static const int sheets = 8;
  static const int rows = 1024;
  static const int columns = 64;
  static const int cells = 4096;
  static const int formulas = 256;
  static const int formulaLength = 512;
  static const int textLength = 4096;
  static const int rangeCells = 4096;
  static const int referencedCells = 65536;
}

/// Functions the web engine allows at all. A formula naming another
/// function makes the web skip the whole workbook.
const Set<String> webFormulaFunctions = {
  'ABS',
  'AND',
  'AVERAGE',
  'COUNT',
  'COUNTA',
  'IF',
  'IFERROR',
  'MAX',
  'MIN',
  'NOT',
  'OR',
  'ROUND',
  'SUM',
};

// Port of `createFormulaTokenizer` from the web policy; matched with
// `matchAsPrefix`, the equivalent of the sticky flag.
final RegExp _webToken = RegExp(
  r"""[ \t]+|"(?:[^"\r\n]|"")*"|([A-Z][A-Z0-9]*)[ \t]*(?=\()|(?:(?:[A-Z_][A-Z0-9_.]*|'[A-Z_][A-Z0-9_. ]{0,30}')!)?(\$?[A-Z]{1,3}\$?[1-9][0-9]*)(?::(\$?[A-Z]{1,3}\$?[1-9][0-9]*))?(?![A-Z0-9_.])|(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:E[+-]?[0-9]+)?|(?:TRUE|FALSE)(?![A-Z0-9_.])|[()+*/^%,=<>-]""",
  caseSensitive: false,
);

final RegExp _forbiddenSheetName = RegExp(r'[:\\/?*\[\]\u0000-\u001f]');

/// Reference cost of one formula as the web counts it, or null when the web
/// would refuse it (and with it, the whole workbook).
int? webFormulaReferenceCost(String source) {
  if (!source.startsWith('=') ||
      source.length > SheetFormulaLimits.formulaLength ||
      source.substring(1).trim().isEmpty) {
    return null;
  }
  var offset = 1;
  var cost = 0;
  while (offset < source.length) {
    final match = _webToken.matchAsPrefix(source, offset);
    if (match == null || match.end == offset) return null;
    offset = match.end;
    final function = match.group(1);
    if (function != null &&
        !webFormulaFunctions.contains(function.toUpperCase())) {
      return null;
    }
    final start = match.group(2);
    if (start == null) continue;
    final first = parseSheetAddress(start)?.cell;
    final end = match.group(3);
    final last = end == null ? first : parseSheetAddress(end)?.cell;
    if (first == null || last == null) return null;
    if (first.row >= SheetFormulaLimits.rows ||
        last.row >= SheetFormulaLimits.rows ||
        first.column >= SheetFormulaLimits.columns ||
        last.column >= SheetFormulaLimits.columns) {
      return null;
    }
    final area =
        ((first.row - last.row).abs() + 1) *
        ((first.column - last.column).abs() + 1);
    if (area > SheetFormulaLimits.rangeCells) return null;
    cost += area;
  }
  return cost;
}

/// Whether the web engine would calculate [workbook] at all (the checks of
/// `prepareWorkbook`).
bool webCalculatesWorkbook(SheetWorkbook workbook) {
  if (workbook.sheets.isEmpty ||
      workbook.sheets.length > SheetFormulaLimits.sheets) {
    return false;
  }
  final names = <String>{};
  var cells = 0;
  var formulas = 0;
  var referenceCost = 0;
  for (final sheet in workbook.sheets) {
    final name = sheet.name;
    if (name.isEmpty ||
        name.runes.length > 31 ||
        _forbiddenSheetName.hasMatch(name) ||
        name != name.trim() ||
        !names.add(name.toUpperCase())) {
      return false;
    }
    cells += sheet.cells.length;
    if (cells > SheetFormulaLimits.cells) return false;
    for (final MapEntry(:key, :value) in sheet.cells.entries) {
      final cell = parseCanonicalSheetKey(key);
      if (cell == null ||
          cell.row >= SheetFormulaLimits.rows ||
          cell.column >= SheetFormulaLimits.columns) {
        return false;
      }
      final literal = sheet.literals?[key] ?? false;
      if (!literal && isSheetFormulaSource(value)) {
        final cost = webFormulaReferenceCost(value);
        if (cost == null) return false;
        referenceCost += cost;
        formulas += 1;
        if (formulas > SheetFormulaLimits.formulas ||
            referenceCost > SheetFormulaLimits.referencedCells) {
          return false;
        }
      } else if (value.length > SheetFormulaLimits.textLength) {
        return false;
      }
    }
  }
  return true;
}
