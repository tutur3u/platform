import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/office_sheets/data/sheet_formula.dart';
import 'package:mobile/l10n/l10n.dart';

/// Size of grid cells and headers.
@immutable
class SheetGridMetrics {
  const SheetGridMetrics({
    this.columnWidth = 96,
    this.rowHeight = 28,
    this.rowHeaderWidth = 48,
    this.columnHeaderHeight = 28,
  });

  /// Taller rows for touch.
  const SheetGridMetrics.touch()
    : columnWidth = 104,
      rowHeight = 36,
      rowHeaderWidth = 48,
      columnHeaderHeight = 32;

  final double columnWidth;
  final double rowHeight;
  final double rowHeaderWidth;
  final double columnHeaderHeight;
}

/// One grid cell: numbers right-aligned, text left-aligned, errors in the
/// error colour, and formulas only the web computes shown as typed in a
/// muted style.
class SheetCellView extends StatelessWidget {
  const SheetCellView({
    required this.display,
    required this.selected,
    super.key,
  });

  final SheetCellDisplay display;
  final bool selected;

  @override
  Widget build(BuildContext context) {
    final tokens = AppTokens.of(context);
    final c = tokens.colorScheme;
    final base = tokens.typography.uiSm.copyWith(color: c.foreground);
    final style = switch (display.kind) {
      SheetDisplayKind.error => base.copyWith(color: c.destructive),
      SheetDisplayKind.unsupported => base.copyWith(
        color: c.mutedForeground,
        fontStyle: FontStyle.italic,
      ),
      _ => base,
    };
    Widget content = Text(
      display.text,
      style: style,
      maxLines: 1,
      softWrap: false,
      overflow: TextOverflow.clip,
      textAlign: display.kind == SheetDisplayKind.number
          ? TextAlign.right
          : TextAlign.left,
    );
    if (display.kind == SheetDisplayKind.unsupported) {
      content = Tooltip(
        message: context.l10n.sheetsFormulaWebOnly,
        child: content,
      );
    }
    final gridLine = BorderSide(color: c.border, width: 0.5);
    return DecoratedBox(
      position: DecorationPosition.foreground,
      decoration: BoxDecoration(
        border: selected
            ? Border.all(color: c.primary, width: 2)
            : Border(right: gridLine, bottom: gridLine),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 6),
        child: Align(
          alignment: display.kind == SheetDisplayKind.number
              ? Alignment.centerRight
              : Alignment.centerLeft,
          child: content,
        ),
      ),
    );
  }
}

/// A column (`B`) or row (`3`) header; the one holding the selection is
/// highlighted.
class SheetHeaderCell extends StatelessWidget {
  const SheetHeaderCell({
    required this.label,
    required this.highlighted,
    super.key,
  });

  final String label;
  final bool highlighted;

  @override
  Widget build(BuildContext context) {
    final tokens = AppTokens.of(context);
    final c = tokens.colorScheme;
    final gridLine = BorderSide(color: c.border, width: 0.5);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: highlighted ? c.accent : c.muted,
        border: Border(right: gridLine, bottom: gridLine),
      ),
      child: Center(
        child: Text(
          label,
          maxLines: 1,
          softWrap: false,
          overflow: TextOverflow.clip,
          style: tokens.typography.caption.copyWith(
            color: highlighted ? c.primary : c.mutedForeground,
          ),
        ),
      ),
    );
  }
}
