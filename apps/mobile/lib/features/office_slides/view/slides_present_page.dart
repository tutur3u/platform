import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/office_slides/slides_deck.dart';
import 'package:mobile/features/office_slides/view/slides_slide_view.dart';
import 'package:mobile/l10n/l10n.dart';

/// Opens the full-window presenter above the shell, starting at
/// [initialIndex]. Resolves to the slide shown last, so the editor can follow.
Future<int?> showSlidesPresenter(
  BuildContext context, {
  required List<MarkdownSlide> slides,
  required int initialIndex,
}) {
  return Navigator.of(context, rootNavigator: true).push<int>(
    PageRouteBuilder<int>(
      pageBuilder: (_, _, _) =>
          SlidesPresentPage(slides: slides, initialIndex: initialIndex),
      transitionsBuilder: (_, animation, _, child) =>
          FadeTransition(opacity: animation, child: child),
    ),
  );
}

/// Presents one slide at a time. Arrow keys, Space and Page Up/Down move;
/// Escape exits. Tapping the right or left half moves forward or back.
class SlidesPresentPage extends StatefulWidget {
  const SlidesPresentPage({
    required this.slides,
    required this.initialIndex,
    super.key,
  });

  final List<MarkdownSlide> slides;
  final int initialIndex;

  @override
  State<SlidesPresentPage> createState() => _SlidesPresentPageState();
}

class _SlidesPresentPageState extends State<SlidesPresentPage> {
  late int _index = widget.slides.isEmpty
      ? 0
      : widget.initialIndex.clamp(0, widget.slides.length - 1);
  final FocusNode _focus = FocusNode(debugLabel: 'slides-presenter');

  @override
  void dispose() {
    _focus.dispose();
    super.dispose();
  }

  void _go(int delta) {
    if (widget.slides.isEmpty) return;
    final next = (_index + delta).clamp(0, widget.slides.length - 1);
    if (next != _index) setState(() => _index = next);
  }

  void _exit() => Navigator.of(context).pop(_index);

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final tokens = AppTokens.of(context);
    final colors = tokens.colorScheme;
    final total = widget.slides.length;
    return CallbackShortcuts(
      bindings: {
        const SingleActivator(LogicalKeyboardKey.arrowRight): () => _go(1),
        const SingleActivator(LogicalKeyboardKey.arrowDown): () => _go(1),
        const SingleActivator(LogicalKeyboardKey.space): () => _go(1),
        const SingleActivator(LogicalKeyboardKey.pageDown): () => _go(1),
        const SingleActivator(LogicalKeyboardKey.arrowLeft): () => _go(-1),
        const SingleActivator(LogicalKeyboardKey.arrowUp): () => _go(-1),
        const SingleActivator(LogicalKeyboardKey.pageUp): () => _go(-1),
        const SingleActivator(LogicalKeyboardKey.escape): _exit,
      },
      child: Focus(
        focusNode: _focus,
        autofocus: true,
        child: PopScope(
          canPop: false,
          onPopInvokedWithResult: (didPop, _) {
            if (!didPop) _exit();
          },
          child: ColoredBox(
            color: colors.background,
            child: SafeArea(
              child: total == 0
                  ? AppStateMessage(
                      icon: LucideIcons.presentation,
                      title: l10n.slidesPresentEmptyTitle,
                      message: l10n.slidesPresentEmptyDescription,
                      actionLabel: l10n.slidesPresentExit,
                      onAction: _exit,
                    )
                  : Column(
                      children: [
                        Expanded(
                          child: LayoutBuilder(
                            builder: (context, constraints) => GestureDetector(
                              behavior: HitTestBehavior.opaque,
                              onTapUp: (details) => _go(
                                details.localPosition.dx <
                                        constraints.maxWidth / 3
                                    ? -1
                                    : 1,
                              ),
                              child: Center(
                                child: Padding(
                                  padding: const EdgeInsets.all(AppSpacing.md),
                                  child: SlidesSlideView(
                                    slide: widget.slides[_index],
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                        _PresenterControls(
                          position: _index + 1,
                          total: total,
                          onPrevious: _index > 0 ? () => _go(-1) : null,
                          onNext: _index < total - 1 ? () => _go(1) : null,
                          onExit: _exit,
                        ),
                      ],
                    ),
            ),
          ),
        ),
      ),
    );
  }
}

class _PresenterControls extends StatelessWidget {
  const _PresenterControls({
    required this.position,
    required this.total,
    required this.onPrevious,
    required this.onNext,
    required this.onExit,
  });

  final int position;
  final int total;
  final VoidCallback? onPrevious;
  final VoidCallback? onNext;
  final VoidCallback onExit;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final tokens = AppTokens.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(
        AppSpacing.md,
        0,
        AppSpacing.md,
        AppSpacing.md,
      ),
      child: Row(
        children: [
          AppIconButton(
            icon: const Icon(LucideIcons.x),
            tooltip: l10n.slidesPresentExit,
            onPressed: onExit,
          ),
          const Spacer(),
          AppIconButton(
            icon: const Icon(LucideIcons.chevronLeft),
            tooltip: l10n.slidesPrevious,
            onPressed: onPrevious,
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: AppSpacing.sm),
            child: Text(
              l10n.slidesPosition(position, total),
              style: tokens.typography.uiSm.copyWith(
                color: tokens.colorScheme.mutedForeground,
              ),
            ),
          ),
          AppIconButton(
            icon: const Icon(LucideIcons.chevronRight),
            tooltip: l10n.slidesNext,
            onPressed: onNext,
          ),
          const Spacer(),
          const SizedBox(width: 40),
        ],
      ),
    );
  }
}
