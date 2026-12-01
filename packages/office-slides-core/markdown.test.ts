import { describe, expect, it } from 'vitest';
import { parseMarkdownDeck } from './markdown.js';

describe('parseMarkdownDeck', () => {
  it('splits slides and preserves raw Markdown and mixed line endings', () => {
    const first = '# Intro\r\n\r\n- **Bold**  \n<div>raw</div>\r';
    const second = '# End\n';
    expect(parseMarkdownDeck(first + '   ---\t\r\n' + second)).toEqual([
      { markdown: first, speakerNotes: '' },
      { markdown: second, speakerNotes: '' },
    ]);
  });

  it('uses the first notes marker per slide and resets at slide boundaries', () => {
    const notes = 'Talk about the demo\r\n<!-- notes -->\nMore notes\n';
    expect(
      parseMarkdownDeck('# Demo\n <!-- notes --> \r\n' + notes + '---\nDone')
    ).toEqual([
      { markdown: '# Demo\n', speakerNotes: notes },
      { markdown: 'Done', speakerNotes: '' },
    ]);
  });

  it('preserves delimiters until a compatible fence closes', () => {
    const markdown = [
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
    const speakerNotes = '~~~markdown\n---\n<!-- notes -->\n~~~\t\n';
    expect(
      parseMarkdownDeck(markdown + '<!-- notes -->\n' + speakerNotes + '---\nB')
    ).toEqual([
      { markdown, speakerNotes },
      { markdown: 'B', speakerNotes: '' },
    ]);
  });

  it('retains the rest of the input inside an unclosed fence', () => {
    const markdown = '~~~\r---\r<!-- notes -->';
    expect(parseMarkdownDeck(markdown)).toEqual([
      { markdown, speakerNotes: '' },
    ]);
  });

  it('treats indented and non-standalone markers as content', () => {
    const markdown =
      '    ---\n\t---\n> ---\n--- text\nSee <!-- notes -->\n```bad`info\n';
    expect(parseMarkdownDeck(markdown + '---\n<!-- notes -->\nCue')).toEqual([
      { markdown, speakerNotes: '' },
      { markdown: '', speakerNotes: 'Cue' },
    ]);
  });

  it('omits blank chunks and handles a delimiter at EOF', () => {
    expect(parseMarkdownDeck('')).toEqual([]);
    expect(parseMarkdownDeck('---\r\n \t\r---\nSlide\n---')).toEqual([
      { markdown: 'Slide\n', speakerNotes: '' },
    ]);
  });

  it('preserves unicode content and notes-only slides across mixed separators', () => {
    const deck = [
      '# Báo cáo quý IV 🚀',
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

    expect(parseMarkdownDeck(deck)).toEqual([
      {
        markdown: '# Báo cáo quý IV 🚀\n',
        speakerNotes: 'Nhấn mạnh doanh thu 東京\n',
      },
      {
        markdown: '',
        speakerNotes: 'Pause for Q&A\n',
      },
      {
        markdown: '# Summary',
        speakerNotes: '',
      },
    ]);
  });

  it('preserves deterministic slide ordering across interleaved blank chunks and reordered blocks', () => {
    const blocks = ['# One\n', '# Two\n<!-- notes -->\nCue 2\n', '# One\n'];
    const deck = `---\n\n---\n${blocks.join('---\n   \n---\n')}---\n`;
    expect(parseMarkdownDeck(deck)).toEqual([
      { markdown: '# One\n', speakerNotes: '' },
      { markdown: '# Two\n', speakerNotes: 'Cue 2\n' },
      { markdown: '# One\n', speakerNotes: '' },
    ]);

    const reordered = [blocks[1], blocks[0], blocks[2]].join('---\n');
    expect(parseMarkdownDeck(reordered).map((slide) => slide.markdown)).toEqual(
      ['# Two\n', '# One\n', '# One\n']
    );
  });

  it('handles whitespace-only notes, EOF notes marker, and non-3-hyphen rules', () => {
    expect(
      parseMarkdownDeck(
        '# Slide\n<!-- notes -->\n   \t\n---\n  \n<!-- notes -->\n  \n---\n# Next\n<!-- notes -->'
      )
    ).toEqual([
      { markdown: '# Slide\n', speakerNotes: '   \t\n' },
      { markdown: '# Next\n', speakerNotes: '' },
    ]);
    expect(parseMarkdownDeck('<!-- notes -->')).toEqual([]);

    const nonRules = '# Rules\n--\n----\n-----\n';
    expect(parseMarkdownDeck(nonRules)).toEqual([
      { markdown: nonRules, speakerNotes: '' },
    ]);
  });

  it('respects tilde fence rules, unclosed fences in notes, and CR-only decks', () => {
    const tildeMarkdown = [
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
    expect(parseMarkdownDeck(`${tildeMarkdown}---\n# After`)).toEqual([
      { markdown: tildeMarkdown, speakerNotes: '' },
      { markdown: '# After', speakerNotes: '' },
    ]);

    const unclosedNotesDeck =
      '# Slide 1\n<!-- notes -->\n```\n---\n# Still notes';
    expect(parseMarkdownDeck(unclosedNotesDeck)).toEqual([
      { markdown: '# Slide 1\n', speakerNotes: '```\n---\n# Still notes' },
    ]);

    const crDeck = '# First\r<!-- notes -->\rCue 1\r---\r# Second\r';
    expect(parseMarkdownDeck(crDeck)).toEqual([
      { markdown: '# First\r', speakerNotes: 'Cue 1\r' },
      { markdown: '# Second\r', speakerNotes: '' },
    ]);
  });
});
