import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/shell/view/shell_chrome_style.dart';
import 'package:mobile/features/shell/view/shell_sidebar_resize_handle.dart';
import 'package:mobile/l10n/l10n.dart';

/// The edge control straddles the divider without consuming body width.
/// The transparent overhang passes page clicks through while it is hidden.
class ShellSidebarEdge extends StatefulWidget {
  const ShellSidebarEdge({
    required this.expanded,
    required this.onToggle,
    required this.child,
    this.resize,
    super.key,
  });

  static const double overhang = 16;
  final bool expanded;
  final VoidCallback? onToggle;
  final Widget child;

  /// Makes the divider a resize handle with smart snapping.
  final ShellSidebarResize? resize;

  @override
  State<ShellSidebarEdge> createState() => _ShellSidebarEdgeState();
}

class _ShellSidebarEdgeState extends State<ShellSidebarEdge> {
  bool _hovered = false;
  bool _focused = false;

  @override
  Widget build(BuildContext context) {
    final style = ShellChromeStyle.of(context);
    final visible = _hovered || _focused;
    final rtl = Directionality.of(context) == TextDirection.rtl;
    return MouseRegion(
      hitTestBehavior: HitTestBehavior.deferToChild,
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: Stack(
        fit: StackFit.expand,
        children: [
          Padding(
            padding: const EdgeInsetsDirectional.only(
              end: ShellSidebarEdge.overhang,
            ),
            child: widget.child,
          ),
          if (widget.resize case final resize?)
            PositionedDirectional(
              top: 0,
              bottom: 0,
              end:
                  ShellSidebarEdge.overhang -
                  ShellSidebarResizeHandle.extent / 2,
              width: ShellSidebarResizeHandle.extent,
              child: ShellSidebarResizeHandle(resize: resize),
            ),
          Align(
            alignment: AlignmentDirectional.centerEnd,
            child: Focus(
              skipTraversal: true,
              onFocusChange: (focused) => setState(() => _focused = focused),
              child: IgnorePointer(
                ignoring: !visible,
                child: AnimatedOpacity(
                  duration: style.motion(
                    context,
                    const Duration(milliseconds: 150),
                  ),
                  opacity: visible ? 1 : 0,
                  child: Material(
                    color: style.page,
                    shape: CircleBorder(
                      side: BorderSide(color: style.border, width: 2),
                    ),
                    child: IconButton(
                      key: const ValueKey('sidebar-edge-toggle'),
                      tooltip: widget.expanded
                          ? context.l10n.appearanceSidebarCollapsed
                          : context.l10n.appearanceSidebarOpen,
                      style: IconButton.styleFrom(
                        fixedSize: const Size.square(32),
                        minimumSize: const Size.square(32),
                        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        padding: EdgeInsets.zero,
                      ),
                      iconSize: 16,
                      onPressed: widget.onToggle,
                      icon: Icon(
                        widget.expanded != rtl
                            ? LucideIcons.chevronLeft
                            : LucideIcons.chevronRight,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
