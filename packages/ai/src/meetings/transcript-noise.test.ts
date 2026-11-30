import { describe, expect, it } from 'vitest';
import { formatTranscriptChunk } from './transcript';
import { isTranscriptNoise, transcriptNoiseKind } from './transcript-noise';

describe('transcriptNoiseKind', () => {
  it.each([
    ['[Không có lời nói nghe được]', 'silence'],
    ['[No audible speech]', 'silence'],
    ['(silence)', 'silence'],
    ['[Im lặng.]', 'silence'],
    ['[Music]', 'music'],
    ['[nhạc nền]', 'music'],
    ['[inaudible]', 'inaudible'],
    ['[Không nghe rõ]', 'inaudible'],
    ['[crosstalk]', 'overlap'],
    ['[Nói chồng lên nhau]', 'overlap'],
    ['[Music] [No audible speech]', 'music'],
    ['[No audible speech] [Music]', 'music'],
    ['[inaudible] [crosstalk]', 'overlap'],
    ['[Không có lời nói nghe được]'.normalize('NFD'), 'silence'],
  ])('reads %s as %s', (text, kind) => {
    expect(transcriptNoiseKind(text)).toBe(kind);
  });

  it.each([
    'Hello everyone',
    'Let us start [inaudible] the budget',
    '[Laughs] that is funny',
    '[Speaker 2]',
    '',
    null,
  ])('keeps %s as speech', (text) => {
    expect(isTranscriptNoise(text)).toBe(false);
  });
});

describe('formatTranscriptChunk', () => {
  it('leaves noise-only segments out of the notes input', () => {
    const usage = {
      segments: [
        {
          speaker: null,
          kind: 'microphone',
          startSeconds: 1,
          transcript: '[No audible speech]',
        },
        {
          speaker: null,
          kind: 'microphone',
          startSeconds: 4,
          transcript: 'Ship on Friday',
        },
      ],
    };
    const text = formatTranscriptChunk({
      start_seconds: 0,
      transcript: null,
      usage,
    });
    expect(text).not.toContain('No audible speech');
    expect(text).toContain('Ship on Friday');
    expect(
      formatTranscriptChunk({
        start_seconds: 0,
        transcript: '[Không có lời nói nghe được]',
        usage: {},
      })
    ).toBe('');
  });
});
