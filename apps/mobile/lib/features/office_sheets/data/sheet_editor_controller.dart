import 'package:flutter/foundation.dart';
import 'package:mobile/features/office_sheets/data/sheet_address.dart';
import 'package:mobile/features/office_sheets/data/sheet_formula.dart';
import 'package:mobile/features/office_sheets/data/sheet_workbook.dart';

/// Where a pending edit is typed: in the grid (or the phone cell editor) or
/// in the formula bar.
enum SheetEditOrigin { cell, formula }

/// Where the selection goes after an edit is committed.
enum SheetMove { down, up, right, left, none }

@immutable
class SheetEditing {
  const SheetEditing({
    required this.sheetId,
    required this.cell,
    required this.draft,
    required this.origin,
  });

  final String sheetId;
  final SheetCell cell;
  final String draft;
  final SheetEditOrigin origin;

  SheetEditing withDraft(String next) =>
      SheetEditing(sheetId: sheetId, cell: cell, draft: next, origin: origin);
}

/// Workbook document, per-sheet selection and the pending cell edit, like
/// the web `useSheetsWorkbook`. Switching tabs changes `activeSheetId` but
/// does not count as an unsaved change on its own.
class SheetEditorController extends ChangeNotifier {
  SheetEditorController(SheetWorkbook workbook, {required this.readOnly})
    : _workbook = workbook;

  final bool readOnly;
  SheetWorkbook _workbook;
  SheetFormulaEngine? _engine;
  final Map<String, SheetCell> _selections = {};
  SheetEditing? _editing;
  int _changes = 0;
  int _savedChanges = 0;

  SheetWorkbook get workbook => _workbook;
  SheetWorksheet get sheet => _workbook.activeSheet;
  SheetEditing? get editing => _editing;

  /// The pending edit when it belongs to the visible sheet.
  SheetEditing? get editingHere =>
      _editing?.sheetId == sheet.id ? _editing : null;

  SheetCell get selection {
    final current = sheet;
    final cell = _selections[current.id] ?? SheetCell.origin;
    return current.contains(cell) ? cell : SheetCell.origin;
  }

  /// Raw input shown in the formula bar: the draft while editing, otherwise
  /// the selected cell's stored source.
  String get formulaText => editingHere?.draft ?? sheet.source(selection);

  /// A counter of content changes, so a save can tell whether edits landed
  /// while it was in flight.
  int get changeCount => _changes;

  bool get hasPendingDraft {
    final pending = _editing;
    if (pending == null) return false;
    final owner = _workbook.sheetById(pending.sheetId);
    return owner != null && owner.source(pending.cell) != pending.draft;
  }

  bool get dirty => _changes != _savedChanges || hasPendingDraft;

  SheetFormulaEngine get engine => _engine ??= SheetFormulaEngine(_workbook);

  SheetCellDisplay display(SheetCell cell) {
    final pending = editingHere;
    if (pending != null && pending.cell == cell) {
      return SheetCellDisplay(
        pending.draft.isEmpty ? SheetDisplayKind.empty : SheetDisplayKind.text,
        pending.draft,
      );
    }
    return engine.display(sheet, cell);
  }

  void _setWorkbook(SheetWorkbook next, {required bool content}) {
    if (identical(next, _workbook)) return;
    _workbook = next;
    _engine = null;
    if (content) _changes += 1;
  }

  /// Ends the pending edit, storing its draft.
  void _flush() {
    final pending = _editing;
    if (pending == null) return;
    _editing = null;
    _setWorkbook(
      _workbook.setCellSource(pending.sheetId, pending.cell, pending.draft),
      content: true,
    );
  }

  /// Stores any pending edit and returns the workbook to save.
  SheetWorkbook snapshot() {
    final hadEdit = _editing != null;
    _flush();
    if (hadEdit) notifyListeners();
    return _workbook;
  }

  void select(SheetCell cell) {
    _flush();
    _selections[sheet.id] = cell.clamp(sheet.columnCount, sheet.rowCount);
    notifyListeners();
  }

  void moveBy(int columns, int rows) => select(selection.shift(columns, rows));

  void beginEdit({required SheetEditOrigin origin, String? initial}) {
    if (readOnly) return;
    final cell = selection;
    _editing = SheetEditing(
      sheetId: sheet.id,
      cell: cell,
      draft: initial ?? sheet.source(cell),
      origin: origin,
    );
    notifyListeners();
  }

  /// Updates the draft, starting a formula-bar edit when none is pending.
  void changeDraft(String draft) {
    if (readOnly) return;
    final pending = editingHere;
    if (pending == null) {
      beginEdit(origin: SheetEditOrigin.formula, initial: draft);
      return;
    }
    if (pending.draft == draft) return;
    _editing = pending.withDraft(draft);
    notifyListeners();
  }

  /// Stores the pending edit and moves the selection.
  void commit(SheetMove move) {
    final pending = _editing;
    _flush();
    if (move != SheetMove.none &&
        (pending == null || pending.sheetId == sheet.id)) {
      final from = pending?.cell ?? selection;
      final (dc, dr) = switch (move) {
        SheetMove.down => (0, 1),
        SheetMove.up => (0, -1),
        SheetMove.right => (1, 0),
        SheetMove.left => (-1, 0),
        SheetMove.none => (0, 0),
      };
      _selections[sheet.id] = from
          .shift(dc, dr)
          .clamp(sheet.columnCount, sheet.rowCount);
    }
    notifyListeners();
  }

  void cancel() {
    if (_editing == null) return;
    _editing = null;
    notifyListeners();
  }

  void clearSelection() {
    if (readOnly) return;
    _editing = null;
    _setWorkbook(
      _workbook.setCellSource(sheet.id, selection, ''),
      content: true,
    );
    notifyListeners();
  }

  void selectSheet(String sheetId) {
    _flush();
    _setWorkbook(_workbook.setActiveSheet(sheetId), content: false);
    notifyListeners();
  }

  bool get canAddSheet => !readOnly && _workbook.canAddSheet;

  void addSheet(String name) {
    if (!canAddSheet) return;
    _flush();
    _setWorkbook(
      _workbook.addSheet(createSheetWorksheet(id: createSheetId(), name: name)),
      content: true,
    );
    notifyListeners();
  }

  /// Marks the changes up to [changeCount] as saved.
  void markSaved(int changeCount) {
    _savedChanges = changeCount;
    notifyListeners();
  }
}
