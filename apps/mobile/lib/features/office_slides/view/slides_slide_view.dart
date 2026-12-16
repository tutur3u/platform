import 'package:flutter/material.dart';
import 'package:flutter_markdown_plus/flutter_markdown_plus.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/office_slides/slides_deck.dart';

/// Design width a slide is laid out at before it is scaled to fit, so a
/// thumbnail, the preview and the presenter all wrap text identically.
const double _slideWidth = 960;
const double _slideHeight = 540;

/// A 16:9 slide rendered from its Markdown, matching the web renderer's
/// proportions: base text at 2.6% of the slide width, 6% padding, content
/// centred vertically. Images show their alt text and links stay inert.
class SlidesSlideView extends StatelessWidget {
  const SlidesSlideView({
    required this.slide,
    this.framed = true,
    this.selectable = false,
    super.key,
  });

  final MarkdownSlide? slide;

  /// Draws the card background, border and rounded corners.
  final bool framed;
  final bool selectable;

  @override
  Widget build(BuildContext context) {
    final tokens = AppTokens.of(context);
    final colors = tokens.colorScheme;
    final content = FittedBox(
      child: SizedBox(
        width: _slideWidth,
        height: _slideHeight,
        child: ClipRect(
          child: Padding(
            padding: const EdgeInsets.all(_slideWidth * 0.06),
            child: Align(
              alignment: AlignmentDirectional.centerStart,
              child: SingleChildScrollView(
                physics: const NeverScrollableScrollPhysics(),
                child: _SlideMarkdown(
                  data: slide?.markdown ?? '',
                  selectable: selectable,
                ),
              ),
            ),
          ),
        ),
      ),
    );
    return AspectRatio(
      aspectRatio: 16 / 9,
      child: framed
          ? DecoratedBox(
              decoration: BoxDecoration(
                color: colors.card,
                borderRadius: BorderRadius.circular(AppRadius.md),
                border: Border.all(color: colors.border),
              ),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(AppRadius.md),
                child: content,
              ),
            )
          : ColoredBox(color: colors.card, child: content),
    );
  }
}

class _SlideMarkdown extends StatelessWidget {
  const _SlideMarkdown({required this.data, required this.selectable});

  final String data;
  final bool selectable;

  @override
  Widget build(BuildContext context) {
    final tokens = AppTokens.of(context);
    final colors = tokens.colorScheme;
    const base = _slideWidth * 0.026;
    final body = tokens.typography.p.copyWith(
      fontSize: base,
      height: 1.5,
      color: colors.cardForeground,
    );
    TextStyle heading(double scale, double height) => body.copyWith(
      fontSize: base * scale,
      height: height,
      fontWeight: FontWeight.w600,
    );
    final mono = tokens.typography.numeric.copyWith(
      fontSize: base * 0.85,
      color: colors.cardForeground,
      backgroundColor: colors.muted,
    );
    return MarkdownBody(
      data: data,
      selectable: selectable,
      softLineBreak: true,
      imageBuilder: (uri, title, alt) => Text(alt ?? '', style: body),
      styleSheet: MarkdownStyleSheet(
        p: body,
        h1: heading(2.2, 1.2),
        h2: heading(1.6, 1.2),
        h3: heading(1.25, 1.3),
        h4: heading(1.1, 1.3),
        h5: heading(1, 1.4),
        h6: heading(1, 1.4),
        strong: const TextStyle(fontWeight: FontWeight.w700),
        em: const TextStyle(fontStyle: FontStyle.italic),
        a: body.copyWith(
          color: colors.primary,
          decoration: TextDecoration.underline,
        ),
        listBullet: body,
        code: mono,
        codeblockPadding: const EdgeInsets.all(base * 0.6),
        codeblockDecoration: BoxDecoration(
          color: colors.muted,
          borderRadius: BorderRadius.circular(AppRadius.sm),
        ),
        blockquote: body.copyWith(color: colors.mutedForeground),
        blockquotePadding: const EdgeInsets.only(left: base * 0.8),
        blockquoteDecoration: BoxDecoration(
          border: BorderDirectional(
            start: BorderSide(color: colors.border, width: 4),
          ),
        ),
        tableBody: body.copyWith(fontSize: base * 0.85),
        tableHead: body.copyWith(
          fontSize: base * 0.85,
          fontWeight: FontWeight.w600,
        ),
        tableBorder: TableBorder.all(color: colors.border),
        tableCellsPadding: const EdgeInsets.symmetric(horizontal: base * 0.4),
        blockSpacing: base * 0.6,
        listIndent: base * 1.2,
        h1Padding: EdgeInsets.zero,
        h2Padding: EdgeInsets.zero,
        h3Padding: EdgeInsets.zero,
        pPadding: EdgeInsets.zero,
      ),
    );
  }
}
