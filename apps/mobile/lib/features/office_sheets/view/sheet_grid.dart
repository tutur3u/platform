import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:mobile/features/office_sheets/data/sheet_address.dart';
import 'package:mobile/features/office_sheets/data/sheet_formula.dart';
import 'package:mobile/features/office_sheets/view/sheet_cell_view.dart';

/// Sparse spreadsheet grid with a frozen column-header row and row-number
/// column. Rows are built lazily by a [ListView]; each row builds only the
/// columns in view, so a 256 x 100000 sheet costs what its viewport shows.
class SheetGrid extends StatefulWidget {
  const SheetGrid({
    required this.columnCount,
    required this.rowCount,
    required this.selection,
    required this.display,
    required this.onSelect,
    required this.label,
    this.onActivate,
    this.onKeyEvent,
    this.focusNode,
    this.metrics = const SheetGridMetrics(),
    super.key,
  });

  final int columnCount;
  final int rowCount;
  final SheetCell selection;
  final SheetCellDisplay Function(SheetCell cell) display;
  final ValueChanged<SheetCell> onSelect;

  /// A double tap on a cell, which opens it for editing.
  final ValueChanged<SheetCell>? onActivate;
  final FocusOnKeyEventCallback? onKeyEvent;
  final FocusNode? focusNode;
  final SheetGridMetrics metrics;

  /// Accessible name of the grid, the sheet name.
  final String label;

  @override
  State<SheetGrid> createState() => _SheetGridState();
}

class _SheetGridState extends State<SheetGrid> {
  final ScrollController _horizontal = ScrollController();
  final ScrollController _vertical = ScrollController();
  final ScrollController _columnHeaders = ScrollController();
  final ScrollController _rowHeaders = ScrollController();
  final ValueNotifier<(int, int)> _columns = ValueNotifier((0, 0));
  Size _viewport = Size.zero;
  SheetCell? _lastTap;
  DateTime _lastTapAt = DateTime.fromMillisecondsSinceEpoch(0);

  SheetGridMetrics get _m => widget.metrics;

  @override
  void initState() {
    super.initState();
    _horizontal.addListener(_onHorizontal);
    _vertical.addListener(_onVertical);
  }

  @override
  void didUpdateWidget(covariant SheetGrid oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.selection != widget.selection) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _ensureVisible(widget.selection);
      });
    }
    if (oldWidget.columnCount != widget.columnCount) _updateColumns();
  }

  @override
  void dispose() {
    _horizontal.dispose();
    _vertical.dispose();
    _columnHeaders.dispose();
    _rowHeaders.dispose();
    _columns.dispose();
    super.dispose();
  }

  void _onHorizontal() {
    _follow(_columnHeaders, _horizontal);
    _updateColumns();
  }

  void _onVertical() => _follow(_rowHeaders, _vertical);

  static void _follow(ScrollController header, ScrollController body) {
    if (!header.hasClients || !body.hasClients) return;
    final position = header.position;
    final offset = body.offset.clamp(
      position.minScrollExtent,
      position.maxScrollExtent,
    );
    if (offset != position.pixels) header.jumpTo(offset);
  }

  /// Visible column window, with one column of slack on each side.
  void _updateColumns() => _columns.value = _window();

  (int, int) _window() {
    final offset = _horizontal.hasClients ? _horizontal.offset : 0.0;
    final first = (offset / _m.columnWidth).floor() - 1;
    final last = ((offset + _viewport.width) / _m.columnWidth).ceil() + 1;
    return (
      first.clamp(0, widget.columnCount - 1),
      last.clamp(0, widget.columnCount - 1),
    );
  }

  void _ensureVisible(SheetCell cell) {
    _scrollInto(
      _horizontal,
      cell.column * _m.columnWidth,
      _m.columnWidth,
      _viewport.width,
    );
    _scrollInto(
      _vertical,
      cell.row * _m.rowHeight,
      _m.rowHeight,
      _viewport.height,
    );
  }

  static void _scrollInto(
    ScrollController controller,
    double start,
    double extent,
    double viewport,
  ) {
    if (!controller.hasClients || viewport <= 0) return;
    final offset = controller.offset;
    double? target;
    if (start < offset) {
      target = start;
    } else if (start + extent > offset + viewport) {
      target = start + extent - viewport;
    }
    if (target == null) return;
    final position = controller.position;
    controller.jumpTo(
      target.clamp(position.minScrollExtent, position.maxScrollExtent),
    );
  }

  void _onTapUp(TapUpDetails details) {
    widget.focusNode?.requestFocus();
    final local = details.localPosition;
    final vertical = _vertical.hasClients ? _vertical.offset : 0.0;
    final column = (local.dx / _m.columnWidth).floor();
    // Overscroll bounce can put the tap above row 1.
    final row = ((local.dy + vertical) / _m.rowHeight).floor();
    if (column < 0 ||
        row < 0 ||
        column >= widget.columnCount ||
        row >= widget.rowCount) {
      return;
    }
    final cell = SheetCell(column, row);
    final now = DateTime.now();
    final repeat =
        cell == _lastTap && now.difference(_lastTapAt) <= kDoubleTapTimeout;
    _lastTap = repeat ? null : cell;
    _lastTapAt = now;
    widget.onSelect(cell);
    if (repeat) widget.onActivate?.call(cell);
  }

  @override
  Widget build(BuildContext context) {
    final behavior = ScrollConfiguration.of(
      context,
    ).copyWith(scrollbars: false);
    return Semantics(
      label: widget.label,
      container: true,
      child: Focus(
        focusNode: widget.focusNode,
        onKeyEvent: widget.onKeyEvent,
        child: ScrollConfiguration(
          behavior: behavior,
          child: LayoutBuilder(
            builder: (context, constraints) {
              final viewport = Size(
                (constraints.maxWidth - _m.rowHeaderWidth).clamp(
                  0,
                  double.infinity,
                ),
                (constraints.maxHeight - _m.columnHeaderHeight).clamp(
                  0,
                  double.infinity,
                ),
              );
              if (viewport != _viewport) {
                _viewport = viewport;
                WidgetsBinding.instance.addPostFrameCallback((_) {
                  if (mounted) _updateColumns();
                });
              }
              return Column(
                children: [
                  SizedBox(
                    height: _m.columnHeaderHeight,
                    child: Row(
                      children: [
                        SizedBox(
                          width: _m.rowHeaderWidth,
                          child: const SheetHeaderCell(
                            label: '',
                            highlighted: false,
                          ),
                        ),
                        Expanded(child: _columnHeaderStrip()),
                      ],
                    ),
                  ),
                  Expanded(
                    child: Row(
                      children: [
                        SizedBox(
                          width: _m.rowHeaderWidth,
                          child: _rowHeaderStrip(),
                        ),
                        Expanded(child: _body()),
                      ],
                    ),
                  ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }

  Widget _columnHeaderStrip() => ExcludeSemantics(
    child: ListView.builder(
      controller: _columnHeaders,
      scrollDirection: Axis.horizontal,
      physics: const NeverScrollableScrollPhysics(),
      padding: EdgeInsets.zero,
      itemExtent: _m.columnWidth,
      itemCount: widget.columnCount,
      itemBuilder: (context, column) => SheetHeaderCell(
        label: sheetColumnLabel(column),
        highlighted: column == widget.selection.column,
      ),
    ),
  );

  Widget _rowHeaderStrip() => ExcludeSemantics(
    child: ListView.builder(
      controller: _rowHeaders,
      physics: const NeverScrollableScrollPhysics(),
      padding: EdgeInsets.zero,
      itemExtent: _m.rowHeight,
      itemCount: widget.rowCount,
      itemBuilder: (context, row) => SheetHeaderCell(
        label: '${row + 1}',
        highlighted: row == widget.selection.row,
      ),
    ),
  );

  Widget _body() {
    final width = widget.columnCount * _m.columnWidth;
    return Scrollbar(
      controller: _vertical,
      notificationPredicate: (notification) =>
          notification.depth == 1 && notification.metrics.axis == Axis.vertical,
      child: Scrollbar(
        controller: _horizontal,
        child: SingleChildScrollView(
          controller: _horizontal,
          scrollDirection: Axis.horizontal,
          child: SizedBox(
            width: width,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTapUp: _onTapUp,
              child: ListView.builder(
                controller: _vertical,
                padding: EdgeInsets.zero,
                itemExtent: _m.rowHeight,
                itemCount: widget.rowCount,
                itemBuilder: (context, row) => ValueListenableBuilder(
                  valueListenable: _columns,
                  builder: (context, _, _) => _row(row, _window()),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _row(int row, (int, int) window) {
    final (first, last) = window;
    return Stack(
      children: [
        for (var column = first; column <= last; column++)
          Positioned(
            left: column * _m.columnWidth,
            top: 0,
            width: _m.columnWidth,
            height: _m.rowHeight,
            child: SheetCellView(
              display: widget.display(SheetCell(column, row)),
              selected: widget.selection == SheetCell(column, row),
            ),
          ),
      ],
    );
  }
}
