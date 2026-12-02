import {
  type TranscriptNoiseKind,
  transcriptNoiseKind,
} from '@tuturuuu/ai/meetings/transcript-noise';
import type { MeetAiChunk } from '@tuturuuu/internal-api';

type Kind = 'microphone' | 'shared_audio';
type Segment =
  | { erased: true }
  | {
      speaker: { label?: string } | null | undefined;
      kind?: Kind;
      startSeconds: number;
      transcript: string | null;
    };
type Line = TranscriptLine & { label: string | null; kind?: Kind };
export type TranscriptLine = {
  key: string;
  startSeconds: number;
  text: string | null;
  status: string;
};
export type TranscriptSpeechBlock = {
  type: 'speech';
  key: string;
  /** Server-resolved speaker label; null for unattributed audio. */
  label: string | null;
  kind?: Kind;
  lines: TranscriptLine[];
};
/** A run of segments without usable speech, shown as one quiet row. */
export type TranscriptNoiseBlock = {
  type: 'noise';
  key: string;
  noise: TranscriptNoiseKind;
  fromSeconds: number;
  toSeconds: number;
  count: number;
};
type TranscriptGapBlock = {
  type: 'gap';
  key: string;
  startSeconds: number;
};

export type TranscriptBlock =
  | TranscriptSpeechBlock
  | TranscriptNoiseBlock
  | TranscriptGapBlock;

/** Return a single continuous interval backed by recorded failed chunks. */
export function missingAudioRange(chunks: MeetAiChunk[]) {
  const intervals = chunks
    .filter(
      (chunk) =>
        chunk.status === 'failed' &&
        !chunk.erased &&
        !chunk.segments?.some((segment) => 'erased' in segment) &&
        Number.isFinite(chunk.start_seconds) &&
        chunk.start_seconds >= 0 &&
        Number.isFinite(chunk.duration_seconds) &&
        chunk.duration_seconds > 0
    )
    .map((chunk) => ({
      start: chunk.start_seconds,
      end: chunk.start_seconds + chunk.duration_seconds,
    }))
    .sort((a, b) => a.start - b.start);
  const first = intervals[0];
  if (!first) return null;
  let end = first.end;
  for (const interval of intervals.slice(1)) {
    if (interval.start > end) return null;
    end = Math.max(end, interval.end);
  }
  return { start: first.start, end };
}

/** A completed segment without words reads as silence. */
function lineNoise(line: Line): TranscriptNoiseKind | null {
  if (line.status === 'processing' || line.status === 'failed') return null;
  return line.text === null ? 'silence' : transcriptNoiseKind(line.text);
}

/** `m:ss`, or `h:mm:ss` from the first hour on. */
export function transcriptTime(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, '0');
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}`
    : `${minutes}:${rest}`;
}

/**
 * Transcript lines in order, grouped into blocks while the same speaker
 * and source keep talking. Only the server-resolved label names a speaker;
 * client display names are never shown. Erased segments never render, and
 * consecutive silence, music, inaudible or overlapping markers of one kind
 * collapse into a single noise block.
 */
export function transcriptBlocks(
  chunks: MeetAiChunk[],
  showGaps = false
): TranscriptBlock[] {
  // Chunks arrive in session and time order; sessions restart at zero, so
  // only segments within one chunk are reordered.
  const lines = chunks.flatMap((chunk: MeetAiChunk): Line[] => {
    const segments: Segment[] = chunk.segments?.length
      ? chunk.segments
      : chunk.erased
        ? []
        : [
            {
              speaker: chunk.speaker ?? null,
              kind: chunk.speaker?.kind,
              startSeconds: chunk.start_seconds,
              transcript: chunk.transcript,
            },
          ];
    return segments
      .flatMap((segment: Segment, index: number): Line[] =>
        'startSeconds' in segment
          ? [
              {
                key: `${chunk.id}:${index}`,
                label: segment.speaker?.label ?? null,
                kind: segment.kind,
                startSeconds: segment.startSeconds,
                text: segment.transcript?.trim() ? segment.transcript : null,
                status: chunk.status,
              },
            ]
          : []
      )
      .sort((a: Line, b: Line) => a.startSeconds - b.startSeconds);
  });
  const blocks: TranscriptBlock[] = [];
  for (const line of lines) {
    if (showGaps && line.status === 'failed') {
      blocks.push({
        type: 'gap',
        key: line.key,
        startSeconds: line.startSeconds,
      });
      continue;
    }
    const last = blocks.at(-1);
    const noise = lineNoise(line);
    if (noise) {
      // Consecutive markers of one kind collapse into one row, whoever's
      // microphone produced them.
      // A run ends where time goes back, as when a new session starts.
      if (
        last?.type === 'noise' &&
        last.noise === noise &&
        line.startSeconds >= last.toSeconds
      ) {
        last.toSeconds = Math.max(last.toSeconds, line.startSeconds);
        last.count++;
      } else
        blocks.push({
          type: 'noise',
          key: line.key,
          noise,
          fromSeconds: line.startSeconds,
          toSeconds: line.startSeconds,
          count: 1,
        });
      continue;
    }
    const entry = {
      key: line.key,
      startSeconds: line.startSeconds,
      text: line.text,
      status: line.status,
    };
    if (
      last?.type === 'speech' &&
      last.label === line.label &&
      last.kind === line.kind
    )
      last.lines.push(entry);
    else
      blocks.push({
        type: 'speech',
        key: line.key,
        label: line.label,
        kind: line.kind,
        lines: [entry],
      });
  }
  return blocks;
}
