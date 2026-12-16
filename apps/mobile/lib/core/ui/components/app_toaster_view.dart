import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:mobile/core/layout/layout_tokens.dart';
import 'package:mobile/core/ui/components/account_overlay_scope.dart';
import 'package:mobile/core/ui/components/app_toast.dart';
import 'package:mobile/core/ui/components/app_toast_card.dart';

/// Web Sonner's toast width (`--width: 356px`).
const double appToastWideWidth = 356;

/// Gap between expanded toasts and the peek of collapsed ones (`gap={8}`).
const double appToastGap = 8;

const Duration _motion = Duration(milliseconds: 200);

/// Paints one [AppToaster]'s stack in its overlay entry.
class AppToasterView extends StatefulWidget {
  const AppToasterView({
    required this.toaster,
    required this.generation,
    super.key,
  });

  final AppToaster toaster;
  final int generation;

  @override
  State<AppToasterView> createState() => _AppToasterViewState();
}

class _AppToasterViewState extends State<AppToasterView> {
  final _heights = <int, double>{};
  bool _hovered = false;
  bool _focused = false;

  bool get _expanded => _hovered || _focused;

  void _setExpanded({bool? hovered, bool? focused}) {
    final before = _expanded;
    setState(() {
      _hovered = hovered ?? _hovered;
      _focused = focused ?? _focused;
    });
    if (_expanded == before) return;
    if (_expanded) {
      widget.toaster.pause();
    } else {
      widget.toaster.resume();
    }
  }

  void _measured(int id, double height) {
    if (!mounted || _heights[id] == height) return;
    setState(() => _heights[id] = height);
  }

  @override
  void dispose() {
    widget.toaster.viewDisposed(widget.generation);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final scope = AccountOverlayScope.maybeOf(context);
    return ValueListenableBuilder<List<AppToastData>>(
      valueListenable: widget.toaster.toasts,
      builder: (context, toasts, _) {
        final live = <AppToastData>[];
        for (final toast in toasts) {
          if (scope?.allowed == false || scope?.epoch != toast.epoch) {
            // The overlay is building, so retire the toast after this frame.
            WidgetsBinding.instance.addPostFrameCallback(
              (_) => widget.toaster.remove(toast.handle, AppToastClose.removed),
            );
          } else {
            live.add(toast);
          }
        }
        _heights.removeWhere((id, _) => !live.any((t) => t.id == id));
        if (live.isEmpty) return const SizedBox.shrink();
        return _stack(context, live);
      },
    );
  }

  Widget _stack(BuildContext context, List<AppToastData> live) {
    final expanded = _expanded && live.length > 1;
    double height(AppToastData toast) => _heights[toast.id] ?? 56;
    final front = height(live.first);
    final offsets = <double>[];
    var running = 0.0;
    for (final (index, toast) in live.indexed) {
      offsets.add(expanded ? running : appToastGap * index);
      running += height(toast) + appToastGap;
    }
    final stackHeight = expanded
        ? running - appToastGap
        : front + appToastGap * (live.length - 1);
    final wide = widget.toaster.wide;
    final stack = MouseRegion(
      onEnter: (_) => _setExpanded(hovered: true),
      onExit: (_) => _setExpanded(hovered: false),
      child: Focus(
        skipTraversal: true,
        onFocusChange: (focused) => _setExpanded(focused: focused),
        child: AnimatedContainer(
          duration: _motion,
          curve: Curves.easeOutCubic,
          height: stackHeight,
          child: Stack(
            clipBehavior: Clip.none,
            children: [
              for (var index = live.length - 1; index >= 0; index--)
                AnimatedPositioned(
                  key: ValueKey(live[index].id),
                  duration: _motion,
                  curve: Curves.easeOutCubic,
                  left: 0,
                  right: 0,
                  bottom: offsets[index],
                  child: _layer(
                    live[index],
                    index: index,
                    expanded: expanded,
                    frontHeight: front,
                  ),
                ),
            ],
          ),
        ),
      ),
    );
    final bottom = widget.toaster.bottom;
    if (wide) {
      return PositionedDirectional(
        end: AppSpacing.lg,
        bottom: bottom,
        width: appToastWideWidth,
        child: stack,
      );
    }
    return Positioned(
      left: AppSpacing.lg,
      right: AppSpacing.lg,
      bottom: bottom,
      child: Align(
        alignment: Alignment.bottomCenter,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 480),
          child: stack,
        ),
      ),
    );
  }

  Widget _layer(
    AppToastData toast, {
    required int index,
    required bool expanded,
    required double frontHeight,
  }) {
    final front = index == 0;
    final shown = front || expanded;
    Widget card = _MeasuredSize(
      onSize: (size) => _measured(toast.id, size.height),
      child: AppToastCard(
        toast: toast,
        contentVisible: shown,
        closable: shown,
        onClose: () =>
            widget.toaster.remove(toast.handle, AppToastClose.dismissed),
        onAction: () => widget.toaster.act(toast),
      ),
    );
    if (!shown) {
      // Collapsed toasts behind the front one take its height, as Sonner's.
      card = SizedBox(
        height: frontHeight,
        child: ClipRect(
          child: OverflowBox(
            alignment: Alignment.topCenter,
            minHeight: 0,
            maxHeight: double.infinity,
            child: card,
          ),
        ),
      );
    }
    return IgnorePointer(
      ignoring: !shown,
      child: ExcludeSemantics(
        excluding: !shown,
        child: AnimatedScale(
          duration: _motion,
          curve: Curves.easeOutCubic,
          alignment: Alignment.topCenter,
          scale: expanded ? 1 : 1 - 0.05 * index,
          child: Dismissible(
            key: ValueKey(('app-toast-swipe', toast.id)),
            onDismissed: (_) =>
                widget.toaster.remove(toast.handle, AppToastClose.dismissed),
            child: KeyedSubtree(
              key: front ? const ValueKey('app-toast') : null,
              child: card,
            ),
          ),
        ),
      ),
    );
  }
}

/// Reports its child's laid-out size after each layout that changes it.
class _MeasuredSize extends SingleChildRenderObjectWidget {
  const _MeasuredSize({required this.onSize, required super.child});

  final ValueChanged<Size> onSize;

  @override
  RenderObject createRenderObject(BuildContext context) =>
      _RenderMeasuredSize(onSize);

  @override
  void updateRenderObject(
    BuildContext context,
    _RenderMeasuredSize renderObject,
  ) => renderObject.onSize = onSize;
}

class _RenderMeasuredSize extends RenderProxyBox {
  _RenderMeasuredSize(this.onSize);

  ValueChanged<Size> onSize;
  Size? _reported;

  @override
  void performLayout() {
    super.performLayout();
    final size = this.size;
    if (_reported == size) return;
    _reported = size;
    WidgetsBinding.instance.addPostFrameCallback((_) => onSize(size));
  }
}
