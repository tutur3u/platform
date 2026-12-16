import 'package:equatable/equatable.dart';

/// Content schema the Slides editor reads and writes.
const String slidesContentSchema = 'slides';

/// One slide of a Markdown deck.
class MarkdownSlide extends Equatable {
  const MarkdownSlide({required this.markdown, required this.speakerNotes});

  final String markdown;
  final String speakerNotes;

  @override
  List<Object?> get props => [markdown, speakerNotes];
}

final RegExp _slideSeparator = RegExp(r'^ {0,3}---[ \t]*$');
final RegExp _notesSeparator = RegExp(r'^ {0,3}<!-- notes -->[ \t]*$');
final RegExp _fenceLine = RegExp(r'^ {0,3}(`{3,}|~{3,})([\s\S]*)$');
final RegExp _blankSuffix = RegExp(r'^[ \t]*$');
final RegExp _lines = RegExp(r'([^\r\n]*)(\r\n|\r|\n|$)');

/// Splits a Markdown deck the same way as the web Slides editor
/// (`packages/office-slides-core/markdown.ts`): standalone `---` lines start
/// a new slide, the first standalone `<!-- notes -->` line in a slide starts
/// its speaker notes, and top-level code fences protect both delimiters.
/// Empty slides without notes are dropped.
List<MarkdownSlide> parseMarkdownDeck(String source) => [
  for (final (slide, _) in _parseDeck(source)) slide,
];

List<(MarkdownSlide, int)> _parseDeck(String source) {
  final slides = <(MarkdownSlide, int)>[];
  var slideStart = 0;
  int? notesDelimiterStart;
  int? notesContentStart;
  String? openFence;

  void finishSlide(int end) {
    final markdown = source.substring(slideStart, notesDelimiterStart ?? end);
    final notes = notesContentStart == null
        ? ''
        : source.substring(notesContentStart!, end);
    if (markdown.trim().isNotEmpty || notes.trim().isNotEmpty) {
      slides.add((
        MarkdownSlide(markdown: markdown, speakerNotes: notes),
        slideStart,
      ));
    }
    notesDelimiterStart = null;
    notesContentStart = null;
  }

  var position = 0;
  while (position <= source.length) {
    final match = _lines.matchAsPrefix(source, position);
    if (match == null) break;
    final line = match.group(1) ?? '';
    final lineStart = match.start;
    final lineEnd = match.end;
    final fence = _fenceLine.firstMatch(line);
    final fenceRun = fence?.group(1);
    final suffix = fence?.group(2) ?? '';

    if (openFence != null) {
      if (fenceRun != null &&
          fenceRun[0] == openFence[0] &&
          fenceRun.length >= openFence.length &&
          _blankSuffix.hasMatch(suffix)) {
        openFence = null;
      }
    } else if (fenceRun != null &&
        (fenceRun[0] == '~' || !suffix.contains('`'))) {
      openFence = fenceRun;
    } else if (_slideSeparator.hasMatch(line)) {
      finishSlide(lineStart);
      slideStart = lineEnd;
    } else if (notesDelimiterStart == null && _notesSeparator.hasMatch(line)) {
      notesDelimiterStart = lineStart;
      notesContentStart = lineEnd;
    }

    if (lineEnd >= source.length) break;
    position = lineEnd;
  }

  finishSlide(source.length);
  return slides;
}

/// Markdown source stored in a Slides item, or null when the content is not
/// a schema v1 deck. A new deck has null content, which reads as empty.
String? slidesMarkdownFromContent({
  required String schema,
  required int version,
  required Object? content,
}) {
  // A deck saved before its first content has no schema and no content.
  if (schema.isEmpty) return content == null ? '' : null;
  if (schema != slidesContentSchema || version != 1) return null;
  if (content == null) return '';
  if (content is Map && content['markdown'] is String) {
    return content['markdown'] as String;
  }
  return null;
}

Map<String, Object> slidesContentFromMarkdown(String markdown) => {
  'markdown': markdown,
};

/// Source offset where each slide of [parseMarkdownDeck] starts, for
/// moving the caret to a slide picked in the slide list.
List<int> slideStartOffsets(String source) => [
  for (final (_, start) in _parseDeck(source)) start,
];

/// Index of the slide that contains `offset` in `source`, for keeping the
/// preview on the slide being typed.
int slideIndexAtOffset(String source, int offset) {
  var index = 0;
  final slides = _parseDeck(source);
  for (var i = 0; i < slides.length; i++) {
    if (slides[i].$2 <= offset) index = i;
  }
  return index;
}

/// Appends a new slide with a heading placeholder, returning the new source
/// and the caret offset inside the new slide.
(String, int) appendSlide(String source, String heading) {
  final trimmed = source.trimRight();
  final prefix = trimmed.isEmpty ? '' : '$trimmed\n\n---\n\n';
  final next = '$prefix# $heading\n';
  return (next, next.length);
}
