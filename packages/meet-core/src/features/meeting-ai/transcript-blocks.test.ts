import type { MeetAiChunk } from '@tuturuuu/internal-api';
import { expect, it } from 'vitest';
import {
  type TranscriptBlock,
  type TranscriptSpeechBlock,
  transcriptBlocks,
  transcriptTime,
} from './transcript-blocks';

const speech = (blocks: TranscriptBlock[]) =>
  blocks.filter(
    (block): block is TranscriptSpeechBlock => block.type === 'speech'
  );

const alice = { accountId: 'a', label: 'Alice', kind: 'microphone' as const };
const bob = { accountId: 'b', label: 'Bob', kind: 'microphone' as const };
const chunk = (
  id: string,
  sequence: number,
  segments: MeetAiChunk['segments'],
  status = 'completed'
): MeetAiChunk => ({
  id,
  sequence,
  start_seconds: 0,
  duration_seconds: 10,
  status,
  transcript: null,
  cost_usd: null,
  segments,
});
const say = (
  speaker: typeof alice | null,
  startSeconds: number,
  transcript: string
) => ({ speaker, kind: 'microphone' as const, startSeconds, transcript });

it('formats minutes and hours', () => {
  expect(transcriptTime(3)).toBe('0:03');
  expect(transcriptTime(125.9)).toBe('2:05');
  expect(transcriptTime(3725)).toBe('1:02:05');
  expect(transcriptTime(-4)).toBe('0:00');
});

it('groups consecutive lines by speaker in time order within each chunk', () => {
  const blocks = transcriptBlocks([
    chunk('c0', 0, [say(bob, 4, 'Agreed'), say(alice, 1, 'Hi all')]),
    chunk('c1', 1, [say(bob, 12, 'Next item'), say(null, 15, 'Clip')]),
  ]);
  expect(
    speech(blocks).map((block) => [block.label, block.lines.map((l) => l.text)])
  ).toEqual([
    ['Alice', ['Hi all']],
    ['Bob', ['Agreed', 'Next item']],
    [null, ['Clip']],
  ]);
});

it('keeps chunk order across sessions that restart at zero', () => {
  const blocks = transcriptBlocks([
    chunk('late', 0, [say(alice, 600, 'End of first session')]),
    chunk('restart', 0, [say(bob, 0, 'Second session')]),
  ]);
  expect(speech(blocks).map((block) => block.label)).toEqual(['Alice', 'Bob']);
});

it('never renders erased segments and marks pending text', () => {
  const blocks = transcriptBlocks([
    chunk('c0', 0, [{ erased: true }, say(alice, 2, '  ')], 'processing'),
  ]);
  expect(blocks).toHaveLength(1);
  expect(speech(blocks)[0]?.lines).toEqual([
    { key: 'c0:1', startSeconds: 2, text: null, status: 'processing' },
  ]);
});

it('collapses consecutive no-speech markers into one row with a time range', () => {
  const silent = '[Không có lời nói nghe được]';
  const blocks = transcriptBlocks([
    chunk('c0', 0, [say(alice, 5, 'Bắt đầu nhé'), say(null, 11, silent)]),
    chunk('c1', 1, [
      say(null, 21, silent),
      say(bob, 31, '[No audible speech]'),
    ]),
    chunk('c2', 2, [say(null, 41, '   '), say(null, 51, '[Music]')]),
    chunk('c3', 3, [say(alice, 61, 'Tiếp tục')]),
  ]);
  expect(
    blocks.map((block) =>
      block.type === 'noise'
        ? [block.noise, block.fromSeconds, block.toSeconds, block.count]
        : [block.label, block.lines.length]
    )
  ).toEqual([
    ['Alice', 1],
    ['silence', 11, 41, 4],
    ['music', 51, 51, 1],
    ['Alice', 1],
  ]);
});

it('keeps speech that mentions a marker and pending or failed lines', () => {
  const blocks = transcriptBlocks([
    chunk('c0', 0, [say(alice, 1, 'We agreed [inaudible] Friday')]),
    chunk('c1', 1, [say(alice, 11, '')], 'failed'),
  ]);
  expect(speech(blocks)[0]?.lines.map((line) => line.text)).toEqual([
    'We agreed [inaudible] Friday',
    null,
  ]);
});

it('starts a new noise row where a new session restarts the clock', () => {
  const silent = '[No audible speech]';
  const blocks = transcriptBlocks([
    chunk('a', 0, [say(null, 40, silent)]),
    chunk('b', 1, [say(null, 50, silent)]),
    chunk('restart', 0, [say(null, 0, silent)]),
  ]);
  expect(
    blocks.map((block) =>
      block.type === 'noise' ? [block.fromSeconds, block.toSeconds] : null
    )
  ).toEqual([
    [40, 50],
    [0, 0],
  ]);
});

it('reports a continuous failed interval without inferring gaps between known windows', async () => {
  const { missingAudioRange } = await import('./transcript-blocks');
  const failed = {
    id: 'gap',
    sequence: 0,
    start_seconds: 406,
    duration_seconds: 78,
    status: 'failed',
    transcript: null,
    cost_usd: null,
  };
  expect(missingAudioRange([failed])).toEqual({ start: 406, end: 484 });
  expect(
    missingAudioRange([failed, { ...failed, start_seconds: 500 }])
  ).toBeNull();
  expect(missingAudioRange([{ ...failed, erased: true }])).toBeNull();
});
