import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile/core/responsive/responsive_values.dart';
import 'package:mobile/features/office_sheets/data/sheet_address.dart';
import 'package:mobile/features/office_sheets/data/sheet_editor_controller.dart';
import 'package:mobile/features/office_sheets/view/sheet_cell_editor_sheet.dart';
import 'package:mobile/features/office_sheets/view/sheet_cell_view.dart';
import 'package:mobile/features/office_sheets/view/sheet_formula_bar.dart';
import 'package:mobile/features/office_sheets/view/sheet_grid.dart';
import 'package:mobile/features/office_sheets/view/sheet_tabs.dart';
import 'package:mobile/l10n/l10n.dart';

/// Formula bar, grid and sheet tabs over one [SheetEditorController].
///
/// Wide layouts edit with the keyboard: arrows and Tab move, Enter or F2
/// opens the selected cell in the formula bar, typing replaces it, and
/// Delete or Backspace clears it. Phones edit a double-tapped cell in a
/// sheet.
class SheetWorkbookEditor extends StatefulWidget {
  const SheetWorkbookEditor({
    required this.controller,
    this.statusBar,
    super.key,
  });

  final SheetEditorController controller;
  final Widget? statusBar;

  @override
  State<SheetWorkbookEditor> createState() => _SheetWorkbookEditorState();
}

class _SheetWorkbookEditorState extends State<SheetWorkbookEditor> {
  final FocusNode _gridFocus = FocusNode(debugLabel: 'sheet-grid');
  final FocusNode _formulaFocus = FocusNode(debugLabel: 'sheet-formula');

  SheetEditorController get _book => widget.controller;

  @override
  void dispose() {
    _gridFocus.dispose();
    _formulaFocus.dispose();
    super.dispose();
  }

  void _editInFormulaBar({String? initial}) {
    _book.beginEdit(origin: SheetEditOrigin.formula, initial: initial);
    _formulaFocus.requestFocus();
  }

  Future<void> _activate(SheetCell cell) async {
    if (_book.readOnly) return;
    if (!context.isCompact) {
      _editInFormulaBar();
      return;
    }
    final next = await showSheetCellEditor(
      context,
      reference: cell.a1,
      initial: _book.sheet.source(cell),
    );
    if (next == null || !mounted || _book.selection != cell) return;
    _book
      ..beginEdit(origin: SheetEditOrigin.cell, initial: next)
      ..commit(SheetMove.none);
  }

  KeyEventResult _onGridKey(FocusNode node, KeyEvent event) {
    if (event is! KeyDownEvent && event is! KeyRepeatEvent) {
      return KeyEventResult.ignored;
    }
    final keyboard = HardwareKeyboard.instance;
    final shift = keyboard.isShiftPressed;
    final command = keyboard.isMetaPressed || keyboard.isControlPressed;
    final key = event.logicalKey;
    final moves = <LogicalKeyboardKey, (int, int)>{
      LogicalKeyboardKey.arrowUp: (0, -1),
      LogicalKeyboardKey.arrowDown: (0, 1),
      LogicalKeyboardKey.arrowLeft: (-1, 0),
      LogicalKeyboardKey.arrowRight: (1, 0),
      LogicalKeyboardKey.tab: (shift ? -1 : 1, 0),
    };
    if (moves[key] case (final dc, final dr)) {
      _book.moveBy(dc, dr);
      return KeyEventResult.handled;
    }
    if (key == LogicalKeyboardKey.enter ||
        key == LogicalKeyboardKey.numpadEnter ||
        key == LogicalKeyboardKey.f2) {
      if (_book.readOnly) {
        if (key != LogicalKeyboardKey.f2) _book.moveBy(0, shift ? -1 : 1);
      } else {
        _editInFormulaBar();
      }
      return KeyEventResult.handled;
    }
    if (key == LogicalKeyboardKey.delete ||
        key == LogicalKeyboardKey.backspace) {
      _book.clearSelection();
      return KeyEventResult.handled;
    }
    final character = event.character;
    if (!_book.readOnly &&
        !command &&
        !keyboard.isAltPressed &&
        character != null &&
        character.isNotEmpty &&
        character.runes.every((rune) => rune >= 0x20 && rune != 0x7f)) {
      _editInFormulaBar(initial: character);
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  }

  void _commitFromBar(SheetMove move) {
    _book.commit(move);
    _gridFocus.requestFocus();
  }

  void _cancelFromBar() {
    _book.cancel();
    _gridFocus.requestFocus();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final compact = context.isCompact;
    return ListenableBuilder(
      listenable: _book,
      builder: (context, _) {
        final sheet = _book.sheet;
        final selection = _book.selection;
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (widget.statusBar case final statusBar?) statusBar,
            SheetFormulaBar(
              reference: selection.a1,
              value: _book.formulaText,
              readOnly: _book.readOnly,
              focusNode: _formulaFocus,
              onChanged: _book.changeDraft,
              onCommit: _commitFromBar,
              onCancel: _cancelFromBar,
            ),
            Expanded(
              child: SheetGrid(
                key: ValueKey(sheet.id),
                label: sheet.name,
                columnCount: sheet.columnCount,
                rowCount: sheet.rowCount,
                selection: selection,
                display: _book.display,
                focusNode: _gridFocus,
                onKeyEvent: _onGridKey,
                onSelect: _book.select,
                onActivate: (cell) => unawaited(_activate(cell)),
                metrics: compact
                    ? const SheetGridMetrics.touch()
                    : const SheetGridMetrics(),
              ),
            ),
            SheetTabs(
              sheets: _book.workbook.sheets,
              activeId: sheet.id,
              onSelect: _book.selectSheet,
              onAdd: _book.canAddSheet
                  ? () => _book.addSheet(
                      l10n.sheetsNewSheetName(_book.workbook.sheets.length + 1),
                    )
                  : null,
            ),
          ],
        );
      },
    );
  }
}
