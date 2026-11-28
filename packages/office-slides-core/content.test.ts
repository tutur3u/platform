import { describe, expect, it } from 'vitest';
import { parseSlidesContent } from './content.js';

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
    expect(parseSlidesContent('slides', 2, { markdown: '' })).toBeNull();
    expect(parseSlidesContent('slides', 1, { markdown: 123 })).toBeNull();
    expect(parseSlidesContent('slides', 1, null)).toBeNull();
  });
});
