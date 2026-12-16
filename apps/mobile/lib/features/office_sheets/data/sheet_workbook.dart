import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:mobile/features/office_sheets/data/sheet_address.dart';

/// Hard limits of sheet content v1, shared with the web editor.
abstract final class SheetLimits {
  static const int maxSheets = 32;
  static const int maxColumns = 256;
  static const int maxRows = 100000;
  static const int maxCells = 200000;
  static const int maxCellChars = 32767;
  static const int maxText = 200;
  static const int defaultColumns = 26;
  static const int defaultRows = 1000;
}

const String sheetContentSchema = 'sheet';
const int sheetContentSchemaVersion = 1;

const _knownSheetKeys = {
  'id',
  'name',
  'columnCount',
  'rowCount',
  'cells',
  'literals',
};
const _knownWorkbookKeys = {'activeSheetId', 'sheets'};

/// One worksheet. [cells] maps canonical A1 keys to the raw source the user
/// typed (`42`, `=SUM(A1:A3)`); computed values are never stored.
/// [literals] marks cells whose formula-looking source is plain text.
/// [extra] keeps keys this editor does not know so a save never drops them.
@immutable
class SheetWorksheet {
  const SheetWorksheet({
    required this.id,
    required this.name,
    required this.columnCount,
    required this.rowCount,
    this.cells = const {},
    this.literals,
    this.extra = const {},
  });

  final String id;
  final String name;
  final int columnCount;
  final int rowCount;
  final Map<String, String> cells;
  final Map<String, bool>? literals;
  final Map<String, Object?> extra;

  String source(SheetCell cell) => cells[cell.a1] ?? '';

  bool contains(SheetCell cell) =>
      cell.column >= 0 &&
      cell.row >= 0 &&
      cell.column < columnCount &&
      cell.row < rowCount;

  bool isLiteral(SheetCell cell) => literals?[cell.a1] ?? false;

  /// Whether the cell holds a formula an evaluator may run.
  bool isFormula(SheetCell cell) =>
      isSheetFormulaSource(source(cell)) && !isLiteral(cell);

  SheetWorksheet _with({
    required Map<String, String> cells,
    required Map<String, bool>? literals,
  }) => SheetWorksheet(
    id: id,
    name: name,
    columnCount: columnCount,
    rowCount: rowCount,
    cells: Map.unmodifiable(cells),
    literals: literals == null ? null : Map.unmodifiable(literals),
    extra: extra,
  );

  Map<String, Object?> toJson() => {
    'id': id,
    'name': name,
    'columnCount': columnCount,
    'rowCount': rowCount,
    'cells': Map<String, String>.of(cells),
    if (literals != null) 'literals': Map<String, bool>.of(literals!),
    ...extra,
  };
}

bool isSheetFormulaSource(String source) =>
    source.length > 1 && source.startsWith('=');

/// The serialized workbook of schema `sheet` v1.
@immutable
class SheetWorkbook {
  const SheetWorkbook({
    required this.sheets,
    required this.activeSheetId,
    this.extra = const {},
  });

  /// One empty sheet, the content of a new workbook.
  factory SheetWorkbook.empty({required String id, required String name}) {
    final sheet = createSheetWorksheet(id: id, name: name);
    return SheetWorkbook(sheets: [sheet], activeSheetId: sheet.id);
  }

  final List<SheetWorksheet> sheets;
  final String activeSheetId;
  final Map<String, Object?> extra;

  SheetWorksheet get activeSheet => sheets.firstWhere(
    (sheet) => sheet.id == activeSheetId,
    orElse: () => sheets.first,
  );

  SheetWorksheet? sheetById(String id) {
    for (final sheet in sheets) {
      if (sheet.id == id) return sheet;
    }
    return null;
  }

  bool get canAddSheet => sheets.length < SheetLimits.maxSheets;

  Map<String, Object?> toJson() => {
    'activeSheetId': activeSheetId,
    'sheets': [for (final sheet in sheets) sheet.toJson()],
    ...extra,
  };

  /// Stores raw source; an empty string removes the cell. A changed source
  /// is typed input, so the cell's literal mark is dropped, as on the web.
  SheetWorkbook setCellSource(String sheetId, SheetCell cell, String source) {
    return _replaceSheet(sheetId, (sheet) {
      if (!sheet.contains(cell)) return sheet;
      final key = cell.a1;
      if ((sheet.cells[key] ?? '') == source) return sheet;
      if (source.length > SheetLimits.maxCellChars) return sheet;
      final cells = Map<String, String>.of(sheet.cells);
      if (source.isEmpty) {
        cells.remove(key);
      } else {
        if (!sheet.cells.containsKey(key) &&
            _cellCount >= SheetLimits.maxCells) {
          return sheet;
        }
        cells[key] = source;
      }
      return sheet._with(
        cells: cells,
        literals: _remainingLiterals(sheet.literals, key),
      );
    });
  }

  int get _cellCount =>
      sheets.fold(0, (total, sheet) => total + sheet.cells.length);

  SheetWorkbook setActiveSheet(String sheetId) {
    if (sheetId == activeSheetId || sheetById(sheetId) == null) return this;
    return SheetWorkbook(sheets: sheets, activeSheetId: sheetId, extra: extra);
  }

  /// Appends [sheet] and makes it active; refused past the sheet limit.
  SheetWorkbook addSheet(SheetWorksheet sheet) {
    if (!canAddSheet || sheetById(sheet.id) != null) return this;
    return SheetWorkbook(
      sheets: List.unmodifiable([...sheets, sheet]),
      activeSheetId: sheet.id,
      extra: extra,
    );
  }

  SheetWorkbook _replaceSheet(
    String sheetId,
    SheetWorksheet Function(SheetWorksheet sheet) update,
  ) {
    var changed = false;
    final next = [
      for (final sheet in sheets)
        if (sheet.id == sheetId)
          () {
            final updated = update(sheet);
            changed = changed || !identical(updated, sheet);
            return updated;
          }()
        else
          sheet,
    ];
    if (!changed) return this;
    return SheetWorkbook(
      sheets: List.unmodifiable(next),
      activeSheetId: activeSheetId,
      extra: extra,
    );
  }
}

/// Literal marks left after dropping [key]; null once none is left, so the
/// stored sheet loses its `literals` field like the web model's.
Map<String, bool>? _remainingLiterals(Map<String, bool>? current, String key) {
  if (current == null || !current.containsKey(key)) return current;
  final next = Map<String, bool>.of(current)..remove(key);
  return next.isEmpty ? null : next;
}

SheetWorksheet createSheetWorksheet({
  required String id,
  required String name,
  int columnCount = SheetLimits.defaultColumns,
  int rowCount = SheetLimits.defaultRows,
}) => SheetWorksheet(
  id: id,
  name: name,
  columnCount: columnCount,
  rowCount: rowCount,
);

final Random _random = Random.secure();

/// A random version 4 UUID, the id scheme the web editor uses for sheets.
String createSheetId() {
  final bytes = List<int>.generate(16, (_) => _random.nextInt(256));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  final hex = bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
  return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-'
      '${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
}

/// Whether the stored schema is the one this editor writes. Content saved by
/// a newer editor stays unopened rather than being overwritten. An item
/// without a schema is only editable while it has no content yet.
bool hasSheetEditorSchema({
  required String contentSchema,
  required int contentSchemaVersion,
  required Object? content,
}) {
  if (contentSchema.isEmpty) return content == null;
  return contentSchema == sheetContentSchema &&
      contentSchemaVersion == sheetContentSchemaVersion;
}

/// Parses sheet content v1 like the web `parseSheetContent`. Returns null
/// for content the editor cannot represent so it never saves over unknown
/// data. Null content is a new workbook: [createEmpty] supplies its sheet.
SheetWorkbook? parseSheetWorkbook(
  Object? content,
  SheetWorkbook Function() createEmpty,
) {
  if (content == null) return createEmpty();
  if (content is! Map) return null;
  final rawSheets = content['sheets'];
  if (rawSheets is! List ||
      rawSheets.isEmpty ||
      rawSheets.length > SheetLimits.maxSheets) {
    return null;
  }
  final sheets = <SheetWorksheet>[];
  final ids = <String>{};
  var cellCount = 0;
  for (final value in rawSheets) {
    final sheet = _parseWorksheet(value);
    if (sheet == null || !ids.add(sheet.id)) return null;
    cellCount += sheet.cells.length;
    if (cellCount > SheetLimits.maxCells) return null;
    sheets.add(sheet);
  }
  final activeSheetId = content['activeSheetId'];
  if (activeSheetId is! String || !ids.contains(activeSheetId)) return null;
  return SheetWorkbook(
    sheets: List.unmodifiable(sheets),
    activeSheetId: activeSheetId,
    extra: _extra(content, _knownWorkbookKeys),
  );
}

SheetWorksheet? _parseWorksheet(Object? value) {
  if (value is! Map) return null;
  final id = value['id'];
  final name = value['name'];
  if (!_isBoundedText(id) || !_isBoundedText(name)) return null;
  final columnCount = _count(value['columnCount'], SheetLimits.maxColumns);
  final rowCount = _count(value['rowCount'], SheetLimits.maxRows);
  if (columnCount == null || rowCount == null) return null;
  final rawCells = value['cells'];
  if (rawCells is! Map) return null;

  final cells = <String, String>{};
  for (final entry in rawCells.entries) {
    final key = entry.key;
    final source = entry.value;
    if (key is! String ||
        source is! String ||
        source.length > SheetLimits.maxCellChars) {
      return null;
    }
    final cell = parseCanonicalSheetKey(key);
    if (cell == null || cell.column >= columnCount || cell.row >= rowCount) {
      return null;
    }
    cells[key] = source;
  }

  Map<String, bool>? literals;
  if (value.containsKey('literals')) {
    final rawLiterals = value['literals'];
    if (rawLiterals is! Map) return null;
    literals = {};
    for (final entry in rawLiterals.entries) {
      if (entry.value != true || !cells.containsKey(entry.key)) return null;
      literals[entry.key as String] = true;
    }
  }

  return SheetWorksheet(
    id: id! as String,
    name: name! as String,
    columnCount: columnCount,
    rowCount: rowCount,
    cells: Map.unmodifiable(cells),
    literals: literals == null ? null : Map.unmodifiable(literals),
    extra: _extra(value, _knownSheetKeys),
  );
}

bool _isBoundedText(Object? value) =>
    value is String && value.isNotEmpty && value.length <= SheetLimits.maxText;

int? _count(Object? value, int limit) {
  if (value is! num || value is double && value != value.truncateToDouble()) {
    return null;
  }
  if (value is double && !value.isFinite) return null;
  final count = value.toInt();
  return count >= 1 && count <= limit ? count : null;
}

Map<String, Object?> _extra(Map<dynamic, dynamic> json, Set<String> known) =>
    Map.unmodifiable({
      for (final entry in json.entries)
        if (entry.key is String && !known.contains(entry.key))
          entry.key as String: entry.value,
    });
