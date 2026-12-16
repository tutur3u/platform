import 'package:flutter/material.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/responsive/breakpoints.dart';
import 'package:mobile/core/ui/kit/kit.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/office_slides/slides_deck.dart';
import 'package:mobile/features/office_slides/view/slides_slide_strip.dart';
import 'package:mobile/features/office_slides/view/slides_slide_view.dart';
import 'package:mobile/l10n/l10n.dart';

enum SlidesPane { edit, preview }

/// The deck editor regions, as on the web: slide list, Markdown source,
/// preview with speaker notes. Wide windows show all three side by side;
/// narrower ones put the slides in a strip and switch between source and
/// preview.
class SlidesEditorLayout extends StatelessWidget {
  const SlidesEditorLayout({
    required this.source,
    required this.focusNode,
    required this.slides,
    required this.selectedIndex,
    required this.onSelected,
    required this.readOnly,
    required this.pane,
    required this.onPaneChanged,
    required this.statusBar,
    this.onAddSlide,
    super.key,
  });

  final TextEditingController source;
  final FocusNode focusNode;
  final List<MarkdownSlide> slides;
  final int selectedIndex;
  final ValueChanged<int> onSelected;
  final bool readOnly;
  final SlidesPane pane;
  final ValueChanged<SlidesPane> onPaneChanged;
  final Widget statusBar;
  final VoidCallback? onAddSlide;

  MarkdownSlide? get _selected =>
      slides.isEmpty ? null : slides[selectedIndex.clamp(0, slides.length - 1)];

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final wide =
            Breakpoints.fromWidth(constraints.maxWidth) == DeviceClass.expanded;
        return wide ? _wide(context) : _narrow(context);
      },
    );
  }

  Widget _wide(BuildContext context) {
    final colors = AppTokens.of(context).colorScheme;
    final divider = VerticalDivider(width: 1, color: colors.border);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        statusBar,
        Divider(height: 1, color: colors.border),
        Expanded(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              SizedBox(
                width: 200,
                child: SlidesSlideStrip(
                  slides: slides,
                  selectedIndex: selectedIndex,
                  onSelected: onSelected,
                  onAddSlide: onAddSlide,
                ),
              ),
              divider,
              Expanded(child: _SourceEditor(this)),
              divider,
              Expanded(
                child: ListView(
                  padding: const EdgeInsets.all(AppSpacing.lg),
                  children: [
                    _PreviewCaption(slideCount: slides.length),
                    const SizedBox(height: AppSpacing.sm),
                    SlidesSlideView(slide: _selected, selectable: true),
                    const SizedBox(height: AppSpacing.lg),
                    _SpeakerNotes(notes: _selected?.speakerNotes),
                  ],
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _narrow(BuildContext context) {
    final l10n = context.l10n;
    final colors = AppTokens.of(context).colorScheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        statusBar,
        SizedBox(
          height: 96,
          child: SlidesSlideStrip(
            axis: Axis.horizontal,
            slides: slides,
            selectedIndex: selectedIndex,
            onSelected: onSelected,
            onAddSlide: onAddSlide,
          ),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: AppSpacing.md),
          child: AppSegmentedControl<SlidesPane>(
            segments: [
              AppSegment(value: SlidesPane.edit, label: l10n.slidesEditTab),
              AppSegment(value: SlidesPane.preview, label: l10n.slidesPreview),
            ],
            selected: pane,
            onChanged: onPaneChanged,
          ),
        ),
        const SizedBox(height: AppSpacing.sm),
        Divider(height: 1, color: colors.border),
        Expanded(
          child: pane == SlidesPane.edit
              ? _SourceEditor(this)
              : ListView(
                  padding: const EdgeInsets.all(AppSpacing.md),
                  children: [
                    SlidesSlideView(slide: _selected, selectable: true),
                    const SizedBox(height: AppSpacing.lg),
                    _SpeakerNotes(notes: _selected?.speakerNotes),
                  ],
                ),
        ),
      ],
    );
  }
}

class _SourceEditor extends StatelessWidget {
  const _SourceEditor(this.layout);

  final SlidesEditorLayout layout;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final tokens = AppTokens.of(context);
    return Semantics(
      label: l10n.slidesSource,
      textField: true,
      child: AppTextField(
        controller: layout.source,
        focusNode: layout.focusNode,
        readOnly: layout.readOnly,
        borderless: true,
        expands: true,
        maxLines: null,
        textAlignVertical: TextAlignVertical.top,
        keyboardType: TextInputType.multiline,
        placeholder: l10n.slidesSourcePlaceholder,
        style: tokens.typography.numeric.copyWith(height: 1.55),
        contentPadding: const EdgeInsets.all(AppSpacing.lg),
      ),
    );
  }
}

class _PreviewCaption extends StatelessWidget {
  const _PreviewCaption({required this.slideCount});

  final int slideCount;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return AppSectionCaption(
      l10n.slidesPreview,
      trailing: Text(
        l10n.slidesCount(slideCount),
        style: AppTokens.of(context).typography.caption.copyWith(
          color: AppTokens.of(context).colorScheme.mutedForeground,
        ),
      ),
    );
  }
}

class _SpeakerNotes extends StatelessWidget {
  const _SpeakerNotes({required this.notes});

  final String? notes;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final tokens = AppTokens.of(context);
    final text = notes?.trim() ?? '';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AppSectionCaption(l10n.slidesNotes),
        const SizedBox(height: AppSpacing.xs),
        Text(
          text.isEmpty ? l10n.slidesNotesEmpty : text,
          style: tokens.typography.body.copyWith(
            color: text.isEmpty
                ? tokens.colorScheme.mutedForeground
                : tokens.colorScheme.foreground,
          ),
        ),
      ],
    );
  }
}
