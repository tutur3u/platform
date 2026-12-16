import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/office_slides/slides_deck.dart';
import 'package:mobile/features/office_slides/view/slides_slide_view.dart';
import 'package:mobile/l10n/l10n.dart';

/// Numbered slide thumbnails: a vertical column beside the editor on wide
/// windows, a horizontal strip above it on phones.
class SlidesSlideStrip extends StatelessWidget {
  const SlidesSlideStrip({
    required this.slides,
    required this.selectedIndex,
    required this.onSelected,
    this.axis = Axis.vertical,
    this.onAddSlide,
    super.key,
  });

  final List<MarkdownSlide> slides;
  final int selectedIndex;
  final ValueChanged<int> onSelected;
  final Axis axis;
  final VoidCallback? onAddSlide;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final vertical = axis == Axis.vertical;
    final itemCount = slides.length + (onAddSlide == null ? 0 : 1);
    return Semantics(
      label: l10n.slidesSlides,
      container: true,
      child: ListView.separated(
        scrollDirection: axis,
        padding: const EdgeInsets.all(AppSpacing.sm),
        itemCount: itemCount,
        separatorBuilder: (_, _) =>
            const SizedBox(width: AppSpacing.sm, height: AppSpacing.sm),
        itemBuilder: (context, index) {
          if (index == slides.length) {
            return SizedBox(
              width: vertical ? null : 120,
              child: Center(
                child: AppIconButton(
                  icon: const Icon(LucideIcons.plus),
                  tooltip: l10n.slidesAddSlide,
                  onPressed: onAddSlide,
                ),
              ),
            );
          }
          return SizedBox(
            width: vertical ? null : 120,
            child: _Thumbnail(
              slide: slides[index],
              position: index + 1,
              total: slides.length,
              selected: index == selectedIndex,
              onTap: () => onSelected(index),
            ),
          );
        },
      ),
    );
  }
}

class _Thumbnail extends StatelessWidget {
  const _Thumbnail({
    required this.slide,
    required this.position,
    required this.total,
    required this.selected,
    required this.onTap,
  });

  final MarkdownSlide slide;
  final int position;
  final int total;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = AppTokens.of(context);
    final colors = tokens.colorScheme;
    return Semantics(
      button: true,
      selected: selected,
      label: context.l10n.slidesPosition(position, total),
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(
              width: 20,
              child: Text(
                '$position',
                textAlign: TextAlign.end,
                style: tokens.typography.caption.copyWith(
                  color: selected ? colors.primary : colors.mutedForeground,
                ),
              ),
            ),
            const SizedBox(width: AppSpacing.xs),
            Expanded(
              child: DecoratedBox(
                position: DecorationPosition.foreground,
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(AppRadius.md),
                  border: Border.all(
                    color: selected ? colors.primary : Colors.transparent,
                    width: 2,
                  ),
                ),
                child: IgnorePointer(child: SlidesSlideView(slide: slide)),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
