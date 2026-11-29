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
});
