import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/office_slides/slides_deck.dart';

MarkdownSlide _slide(String markdown, [String notes = '']) =>
    MarkdownSlide(markdown: markdown, speakerNotes: notes);

/// Cases ported from packages/office-slides-core/markdown.test.ts so the
/// Flutter deck splits exactly like the web editor and presenter.
void main() {
  group('parseMarkdownDeck parity with web', () {
    test('splits slides and preserves raw Markdown and mixed line endings', () {
      const first = '# Intro\r\n\r\n- **Bold**  \n<div>raw</div>\r';
      const second = '# End\n';
      expect(parseMarkdownDeck('$first   ---\t\r\n$second'), [
        _slide(first),
        _slide(second),
      ]);
    });

    test('uses the first notes marker per slide and resets at boundaries', () {
      const notes = 'Talk about the demo\r\n<!-- notes -->\nMore notes\n';
      expect(parseMarkdownDeck('# Demo\n <!-- notes --> \r\n$notes---\nDone'), [
        _slide('# Demo\n', notes),
        _slide('Done'),
      ]);
    });

    test('preserves delimiters until a compatible fence closes', () {
      final markdown = [
        '  ````md',
        '---',
        '<!-- notes -->',
        '```',
        '~~~~',
        '```` trailing text',
        '    ````',
        '---',
        '   `````  ',
        '',
      ].join('\n');
      const notes = '~~~markdown\n---\n<!-- notes -->\n~~~\t\n';
      expect(parseMarkdownDeck('$markdown<!-- notes -->\n$notes---\nB'), [
        _slide(markdown, notes),
        _slide('B'),
      ]);
    });

    test('retains the rest of the input inside an unclosed fence', () {
      const markdown = '~~~\r---\r<!-- notes -->';
      expect(parseMarkdownDeck(markdown), [_slide(markdown)]);
    });

    test('treats indented and non-standalone markers as content', () {
      const markdown =
          '    ---\n\t---\n> ---\n--- text\nSee <!-- notes -->\n```bad`info\n';
      expect(parseMarkdownDeck('$markdown---\n<!-- notes -->\nCue'), [
        _slide(markdown),
        _slide('', 'Cue'),
      ]);
    });

    test('omits blank chunks and handles a delimiter at EOF', () {
      expect(parseMarkdownDeck(''), isEmpty);
      expect(parseMarkdownDeck('---\r\n \t\r---\nSlide\n---'), [
        _slide('Slide\n'),
      ]);
    });

    test('keeps notes-only slides and unicode', () {
      final deck = [
        '# Báo cáo quý IV',
        '<!-- notes -->',
        'Nhấn mạnh doanh thu 東京',
        '---',
        '<!-- notes -->',
        'Pause for Q&A',
        '---',
        '   ',
        '---',
        '# Summary',
      ].join('\n');
      expect(parseMarkdownDeck(deck), [
        _slide('# Báo cáo quý IV\n', 'Nhấn mạnh doanh thu 東京\n'),
        _slide('', 'Pause for Q&A\n'),
        _slide('# Summary'),
      ]);
    });

    test('whitespace-only notes, EOF notes marker, non-3-hyphen rules', () {
      expect(
        parseMarkdownDeck(
          '# Slide\n<!-- notes -->\n   \t\n---\n  \n<!-- notes -->\n  \n'
          '---\n# Next\n<!-- notes -->',
        ),
        [_slide('# Slide\n', '   \t\n'), _slide('# Next\n')],
      );
      expect(parseMarkdownDeck('<!-- notes -->'), isEmpty);
      const nonRules = '# Rules\n--\n----\n-----\n';
      expect(parseMarkdownDeck(nonRules), [_slide(nonRules)]);
    });

    test('tilde fences, unclosed fences in notes, CR-only decks', () {
      final tilde = [
        '~~~~js `backtick-info`',
        '---',
        '~~~',
        '````',
        '~~~~ trailing',
        '    ~~~~',
        '<!-- notes -->',
        '~~~~~  ',
        '',
      ].join('\n');
      expect(parseMarkdownDeck('$tilde---\n# After'), [
        _slide(tilde),
        _slide('# After'),
      ]);
      expect(
        parseMarkdownDeck('# Slide 1\n<!-- notes -->\n```\n---\n# Still notes'),
        [_slide('# Slide 1\n', '```\n---\n# Still notes')],
      );
      expect(
        parseMarkdownDeck('# First\r<!-- notes -->\rCue 1\r---\r# Second\r'),
        [_slide('# First\r', 'Cue 1\r'), _slide('# Second\r')],
      );
    });
  });

  group('content schema', () {
    test('reads schema v1 markdown and treats null content as empty', () {
      expect(
        slidesMarkdownFromContent(
          schema: 'slides',
          version: 1,
          content: {'markdown': '# Hi'},
        ),
        '# Hi',
      );
      expect(
        slidesMarkdownFromContent(schema: 'slides', version: 1, content: null),
        '',
      );
    });

    test('refuses another schema, version or shape', () {
      expect(
        slidesMarkdownFromContent(schema: 'sheet', version: 1, content: null),
        isNull,
      );
      expect(
        slidesMarkdownFromContent(schema: 'slides', version: 2, content: null),
        isNull,
      );
      expect(
        slidesMarkdownFromContent(
          schema: 'slides',
          version: 1,
          content: {'markdown': 3},
        ),
        isNull,
      );
    });

    test('round-trips markdown into the saved content shape', () {
      expect(slidesContentFromMarkdown('# A\n---\n# B'), {
        'markdown': '# A\n---\n# B',
      });
    });
  });

  group('caret and slide offsets', () {
    const deck = '# One\n---\n\n# Two\n---\n# Three';

    test('maps a caret offset to the slide that contains it', () {
      expect(slideIndexAtOffset(deck, 0), 0);
      expect(slideIndexAtOffset(deck, deck.indexOf('Two')), 1);
      expect(slideIndexAtOffset(deck, deck.length), 2);
    });

    test('skips dropped blank slides', () {
      const blanks = '---\n\n---\n# Only';
      expect(parseMarkdownDeck(blanks), hasLength(1));
      expect(slideIndexAtOffset(blanks, blanks.length), 0);
    });

    test('starts each slide after its separator', () {
      final starts = slideStartOffsets(deck);
      expect(starts, hasLength(3));
      expect(deck.substring(starts[1]).trimLeft(), startsWith('# Two'));
      expect(deck.substring(starts[2]), startsWith('# Three'));
    });

    test('appends a slide after a separator and places the caret', () {
      final (next, caret) = appendSlide('# One\n\n', 'Slide 2');
      expect(next, '# One\n\n---\n\n# Slide 2\n');
      expect(caret, next.length);
      expect(parseMarkdownDeck(next), hasLength(2));
      expect(appendSlide('', 'Slide 1').$1, '# Slide 1\n');
    });
  });
}
