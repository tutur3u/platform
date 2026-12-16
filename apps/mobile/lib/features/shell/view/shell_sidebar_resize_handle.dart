import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile/features/shell/cubit/sidebar_width.dart';
import 'package:mobile/features/shell/view/shell_chrome_style.dart';
import 'package:mobile/l10n/l10n.dart';

/// What the sidebar's resize handle drives. Widths are logical pixels of the
/// labelled sidebar; the icon rail is reported as [collapsed].
class ShellSidebarResize {
  const ShellSidebarResize({
    required this.width,
    required this.collapsed,
    required this.maxWidth,
    required this.onStart,
    required this.onUpdate,
    required this.onEnd,
    required this.onSet,
    required this.onReset,
  });

  /// The labelled width, also while [collapsed].
  final double width;
  final bool collapsed;
  final double maxWidth;

  /// A drag began from the displayed width.
  final VoidCallback onStart;

  /// The pointer moved by this many pixels towards the page.
  final ValueChanged<double> onUpdate;

  /// The drag ended; the frame snaps and persists.
  final VoidCallback onEnd;

  /// Keyboard and assistive changes: a raw width, snapped and persisted.
  final ValueChanged<double> onSet;

  /// Double-click: back to the default width, expanded.
  final VoidCallback onReset;
}

/// The hairline between the sidebar and the page, widened to a grab strip.
/// Drag it to resize with smart snapping, double-click it to reset, or
/// focus it and use the arrow keys (Shift for larger steps), Home to
/// collapse to the icon rail and End for the widest sidebar.
class ShellSidebarResizeHandle extends StatefulWidget {
  const ShellSidebarResizeHandle({required this.resize, super.key});

  final ShellSidebarResize resize;

  /// Width of the grab strip, centred on the divider.
  static const double extent = 8;

  @override
  State<ShellSidebarResizeHandle> createState() =>
      _ShellSidebarResizeHandleState();
}

class _ShellSidebarResizeHandleState extends State<ShellSidebarResizeHandle> {
  bool _hovered = false;
  bool _focused = false;
  bool _dragging = false;

  ShellSidebarResize get _resize => widget.resize;

  double get _shown => _resize.collapsed ? 0 : _resize.width;

  int get _direction =>
      Directionality.of(context) == TextDirection.rtl ? -1 : 1;

  void _step(double delta) {
    final from = _resize.collapsed ? sidebarCollapseThreshold : _resize.width;
    _resize.onSet(from + delta);
  }

  KeyEventResult _onKey(FocusNode node, KeyEvent event) {
    if (event is KeyUpEvent) return KeyEventResult.ignored;
    final step = HardwareKeyboard.instance.isShiftPressed
        ? sidebarKeyLargeStep
        : sidebarKeyStep;
    final key = event.logicalKey;
    if (key == LogicalKeyboardKey.arrowRight) {
      _step(step * _direction);
    } else if (key == LogicalKeyboardKey.arrowLeft) {
      _step(-step * _direction);
    } else if (key == LogicalKeyboardKey.home) {
      _resize.onSet(0);
    } else if (key == LogicalKeyboardKey.end) {
      _resize.onSet(_resize.maxWidth);
    } else if (key == LogicalKeyboardKey.enter ||
        key == LogicalKeyboardKey.space) {
      _resize.onReset();
    } else {
      return KeyEventResult.ignored;
    }
    return KeyEventResult.handled;
  }

  String _value(double width) => width <= 0
      ? context.l10n.appearanceSidebarCollapsed
      : '${width.round()} px';

  @override
  Widget build(BuildContext context) {
    final style = ShellChromeStyle.of(context);
    final active = _hovered || _focused || _dragging;
    final increased = snapSidebarWidth(
      (_resize.collapsed ? sidebarCollapseThreshold : _resize.width) +
          sidebarKeyStep,
      previous: _resize.width,
      maxWidth: _resize.maxWidth,
      magnetic: false,
    );
    final decreased = snapSidebarWidth(
      _shown - sidebarKeyStep,
      previous: _resize.width,
      maxWidth: _resize.maxWidth,
      magnetic: false,
    );
    return Semantics(
      key: const ValueKey('sidebar-resize-handle'),
      container: true,
      slider: true,
      label: context.l10n.shellSidebarResize,
      value: _value(_shown),
      increasedValue: _value(increased.width),
      decreasedValue: _value(decreased.collapsed ? 0 : decreased.width),
      onIncrease: () => _step(sidebarKeyStep),
      onDecrease: () => _step(-sidebarKeyStep),
      child: Focus(
        onFocusChange: (focused) => setState(() => _focused = focused),
        onKeyEvent: _onKey,
        child: MouseRegion(
          cursor: SystemMouseCursors.resizeColumn,
          onEnter: (_) => setState(() => _hovered = true),
          onExit: (_) => setState(() => _hovered = false),
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            dragStartBehavior: DragStartBehavior.down,
            onDoubleTap: _resize.onReset,
            onHorizontalDragStart: (_) {
              setState(() => _dragging = true);
              _resize.onStart();
            },
            onHorizontalDragUpdate: (details) =>
                _resize.onUpdate((details.primaryDelta ?? 0) * _direction),
            onHorizontalDragEnd: (_) {
              setState(() => _dragging = false);
              _resize.onEnd();
            },
            onHorizontalDragCancel: () {
              setState(() => _dragging = false);
              _resize.onEnd();
            },
            child: SizedBox(
              width: ShellSidebarResizeHandle.extent,
              child: Center(
                child: AnimatedContainer(
                  duration: style.motion(
                    context,
                    const Duration(milliseconds: 120),
                  ),
                  width: active ? 3 : 0,
                  decoration: BoxDecoration(
                    color: active ? style.borderStrong : Colors.transparent,
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
