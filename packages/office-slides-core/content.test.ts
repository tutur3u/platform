import { describe, expect, it } from 'vitest';
import { parseSlidesContent } from './content.js';
import { parseMarkdownDeck } from './markdown.js';

describe('parseSlidesContent', () => {
  it('preserves Markdown and accepts a blank deck', () => {
    expect(parseSlidesContent('slides', 1, { markdown: '' })).toEqual({
      markdown: '',
    });
    const markdown = '# Slide\r\n<!-- notes -->\r\nSpeaker cue';
    expect(parseSlidesContent('slides', 1, { markdown })).toEqual({ markdown });
  });

  it('rejects unsupported schema versions and malformed payloads', () => {
    expect(parseSlidesContent('sheet', 1, { markdown: '' })).toBeNull();
    expect(parseSlidesContent('', 1, { markdown: '' })).toBeNull();
    expect(parseSlidesContent('slides', 0, { markdown: '' })).toBeNull();
    expect(parseSlidesContent('slides', -1, { markdown: '' })).toBeNull();
    expect(parseSlidesContent('slides', 1.5, { markdown: '' })).toBeNull();
    expect(parseSlidesContent('slides', 2, { markdown: '' })).toBeNull();
    expect(
      parseSlidesContent('slides', Number.POSITIVE_INFINITY, { markdown: '' })
    ).toBeNull();
    expect(
      parseSlidesContent('slides', Number.NaN, { markdown: '' })
    ).toBeNull();
    expect(
      parseSlidesContent('slides', '1' as unknown as number, { markdown: '' })
    ).toBeNull();
    expect(parseSlidesContent('slides', 1, { markdown: 123 })).toBeNull();
    expect(parseSlidesContent('slides', 1, {})).toBeNull();
    expect(parseSlidesContent('slides', 1, [])).toBeNull();
    expect(parseSlidesContent('slides', 1, null)).toBeNull();
    expect(parseSlidesContent('slides', 1, undefined)).toBeNull();
  });

  it('strips unexpected properties and parses directly into ordered slides', () => {
    const payload = Object.assign(Object.create(null), {
      markdown: '# Giới thiệu 🚀\n<!-- notes -->\nMở đầu\n---\n# Kết luận',
      extra: 'ignored',
    });
    const parsed = parseSlidesContent('slides', 1, payload);
    expect(parsed).toEqual({
      markdown: '# Giới thiệu 🚀\n<!-- notes -->\nMở đầu\n---\n# Kết luận',
    });
    expect(parseMarkdownDeck(parsed!.markdown)).toEqual([
      { markdown: '# Giới thiệu 🚀\n', speakerNotes: 'Mở đầu\n' },
      { markdown: '# Kết luận', speakerNotes: '' },
    ]);
  });
});
