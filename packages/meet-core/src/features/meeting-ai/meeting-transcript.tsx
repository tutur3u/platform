'use client';
import {
  transcriptNoiseKind,
  type TranscriptNoiseKind,
} from '@tuturuuu/ai/meetings/transcript-noise';
import {
  ArrowDown,
  AudioLines,
  EarOff,
  Info,
  Loader2,
  Music,
  Users,
  VolumeX,
} from '@tuturuuu/icons';
import type { MeetAiChunk, MeetAiSession } from '@tuturuuu/internal-api';
import { Alert, AlertDescription, AlertTitle } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import { Switch } from '@tuturuuu/ui/switch';
import { Empty } from '@tuturuuu/ui/empty';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { personInitial } from '../call/lib/person-initials';
import {
  type TranscriptNoiseBlock,
  type TranscriptSpeechBlock,
  missingAudioRange,
  transcriptBlocks,
  transcriptTime,
} from './transcript-blocks';

const noiseIcons: Record<TranscriptNoiseKind, typeof VolumeX> = {
  silence: VolumeX,
  music: Music,
  inaudible: EarOff,
  overlap: Users,
};

/** Time gutter shared by every row so timestamps align down the panel. */
const row = 'grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-2';

function SpeechBlock({ block }: { block: TranscriptSpeechBlock }) {
  const t = useTranslations('meet.ai');
  return (
    <article className="space-y-1">
      <div className={cn(row, 'items-center')}>
        <span
          aria-hidden
          className="flex size-6 items-center justify-center justify-self-start rounded-full bg-muted font-medium text-muted-foreground text-xs"
        >
          {personInitial(block.label ?? '')}
        </span>
        <p className="flex min-w-0 items-baseline gap-x-2 text-sm">
          <span className="truncate font-medium">
            {block.label ?? t('speaker_unknown')}
          </span>
          {block.kind === 'shared_audio' && (
            <span className="shrink-0 text-muted-foreground text-xs">
              {t('speaker_shared_audio')}
            </span>
          )}
        </p>
      </div>
      {block.lines.map((line) => (
        <p key={line.key} className={cn(row, 'text-sm leading-relaxed')}>
          <time className="pt-0.5 text-muted-foreground text-xs tabular-nums">
            {transcriptTime(line.startSeconds)}
          </time>
          <span
            className={cn(
              'break-words',
              !line.text && 'text-muted-foreground italic'
            )}
          >
            {line.status === 'processing' && !line.text && (
              <Loader2
                aria-hidden
                className="mr-1 inline size-3 motion-safe:animate-spin"
              />
            )}
            {line.text ||
              t(line.status === 'processing' ? 'processing' : 'missing')}
          </span>
        </p>
      ))}
    </article>
  );
}

function NoiseRow({ block }: { block: TranscriptNoiseBlock }) {
  const t = useTranslations('meet.ai');
  const Icon = noiseIcons[block.noise];
  const from = transcriptTime(block.fromSeconds);
  const to = transcriptTime(block.toSeconds);
  return (
    <p
      data-testid="transcript-noise"
      // A growing run is not news; speech lines carry the live updates.
      aria-live="off"
      className={cn(row, 'items-center text-muted-foreground text-xs')}
    >
      <time className="tabular-nums">{from}</time>
      <span className="flex min-w-0 items-center gap-1.5">
        <Icon aria-hidden className="size-3.5 shrink-0" />
        <span className="truncate">
          {t(`noise_${block.noise}`)}
          {block.count > 1 && from !== to
            ? ` · ${t('noise_until', { time: to })}`
            : ''}
        </span>
      </span>
    </p>
  );
}

/**
 * The meeting transcript as speaker blocks with timestamps in a shared
 * gutter. Runs of silence and other noise collapse into one quiet row and
 * can be hidden. While live it follows new lines unless the reader scrolled
 * up, then offers a jump back.
 */
export function MeetingTranscript({
  chunks,
  heading = true,
  className = 'max-h-80',
  live = false,
  showGaps = false,
  noisePreferenceKey,
}: {
  chunks: MeetAiChunk[];
  /** Off where a card title or tab already names the transcript. */
  heading?: boolean;
  /** Height limit of the scroll area. */
  className?: string;
  /** The transcript is being captured now. */
  live?: boolean;
  showGaps?: boolean;
  noisePreferenceKey?: string;
}) {
  const t = useTranslations('meet.ai');
  const { showNoise, setShowNoise } = useTranscriptNoise(noisePreferenceKey);
  const all = transcriptBlocks(chunks, showGaps);
  const noisy = all.some((block) => block.type === 'noise');
  const blocks = showNoise
    ? all
    : all.filter((block) => block.type !== 'noise');
  // Hidden noise rows never count as unseen lines.
  const lines = blocks.reduce(
    (sum, block) => sum + (block.type === 'speech' ? block.lines.length : 1),
    0
  );
  const scroller = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const [seen, setSeen] = useState(lines);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element || !following || lines === 0) return;
    element.scrollTop = element.scrollHeight;
  }, [lines, following]);
  const unseen = !following && lines > seen;
  const removed = chunks.some(
    (chunk: MeetAiChunk) =>
      chunk.erased ||
      chunk.segments?.some((segment: object) => 'erased' in segment)
  );
  return (
    <section className="relative min-h-0" aria-label={t('transcript')}>
      {(heading || noisy) && (
        <div className="mb-2 flex min-h-8 items-center justify-between gap-2">
          {heading ? (
            <h3 className="font-medium text-sm">{t('transcript')}</h3>
          ) : (
            <span />
          )}
          {noisy &&
            (noisePreferenceKey ? (
              <TranscriptNoiseToggle
                showNoise={showNoise}
                setShowNoise={setShowNoise}
              />
            ) : (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="group/noise"
                onClick={() => setShowNoise(!showNoise)}
              >
                <VolumeX
                  aria-hidden
                  className="size-3.5 text-muted-foreground group-hover/noise:text-accent-foreground"
                />
                <span className="text-muted-foreground group-hover/noise:text-accent-foreground">
                  {t(showNoise ? 'noise_hide' : 'noise_show')}
                </span>
              </Button>
            ))}
        </div>
      )}
      <div
        ref={scroller}
        className={cn('space-y-3 overflow-y-auto pr-1', className)}
        aria-live={live ? 'polite' : undefined}
        onScroll={(event) => {
          const element = event.currentTarget;
          const atEnd =
            element.scrollHeight - element.scrollTop - element.clientHeight <
            48;
          setFollowing(atEnd);
          if (atEnd) setSeen(lines);
        }}
      >
        {removed && (
          <p className="text-muted-foreground text-sm">{t('removed_banner')}</p>
        )}
        {!blocks.length && (
          <Empty
            compact
            icon={live ? AudioLines : VolumeX}
            title={live ? t('transcript_listening_title') : t('empty')}
            description={live ? t('transcript_listening') : undefined}
          />
        )}
        {blocks.map((block) =>
          block.type === 'noise' ? (
            <NoiseRow key={block.key} block={block} />
          ) : block.type === 'gap' ? (
            <p
              key={block.key}
              className={cn(row, 'items-center text-muted-foreground text-xs')}
            >
              <time className="tabular-nums">
                {transcriptTime(block.startSeconds)}
              </time>
              <span className="flex items-center gap-1.5">
                <EarOff aria-hidden className="size-3.5 shrink-0" />
                {t('gap_marker')}
              </span>
            </p>
          ) : (
            <SpeechBlock key={block.key} block={block} />
          )
        )}
      </div>
      {unseen && (
        <div className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-md shadow-sm">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              setFollowing(true);
              setSeen(lines);
            }}
          >
            <ArrowDown aria-hidden className="size-4" />
            {t('transcript_jump')}
          </Button>
        </div>
      )}
    </section>
  );
}

export function transcriptNoisePreferenceKey(accountId: string) {
  return `meet:ended-transcript:hide-noise:${accountId}`;
}

export function useTranscriptNoise(preferenceKey?: string) {
  const [showNoise, setNoise] = useState(!preferenceKey);
  useEffect(() => {
    if (!preferenceKey) return;
    try {
      setNoise(localStorage.getItem(preferenceKey) === 'false');
    } catch {
      setNoise(false);
    }
  }, [preferenceKey]);
  return {
    showNoise,
    setShowNoise: (show: boolean) => {
      setNoise(show);
      if (!preferenceKey) return;
      try {
        localStorage.setItem(preferenceKey, String(!show));
      } catch {
        // Keep the choice for this mount when storage is unavailable.
      }
    },
  };
}

export function TranscriptNoiseToggle({
  showNoise,
  setShowNoise,
}: {
  showNoise: boolean;
  setShowNoise: (show: boolean) => void;
}) {
  const t = useTranslations('meet.ai');
  return (
    <label className="flex items-center gap-2 text-muted-foreground text-xs">
      <Switch
        checked={!showNoise}
        onCheckedChange={(hide) => setShowNoise(!hide)}
      />
      {t('noise_hide')}
    </label>
  );
}

export function isTranscriptQuiet(status: string, text: string | null) {
  return (
    status === 'completed' && (!text || transcriptNoiseKind(text) !== null)
  );
}

export function TranscriptCoverageNotice({
  sessions,
  chunks,
}: {
  sessions: MeetAiSession[];
  chunks: MeetAiChunk[];
}) {
  const t = useTranslations('meet.ai');
  if (!sessions.some((session) => session.notes?.incomplete)) return null;
  const range = sessions.length === 1 ? missingAudioRange(chunks) : null;
  const start = range ? transcriptTime(range.start) : null;
  const end = range ? transcriptTime(range.end) : null;
  return (
    <Alert variant="info" role="note">
      <Info aria-hidden className="size-4" />
      <AlertTitle>{t('partial_notice_title')}</AlertTitle>
      <AlertDescription className="text-muted-foreground">
        {start && end && start !== end
          ? t('partial_notice_range', { start, end })
          : t('partial_notice_body')}
      </AlertDescription>
    </Alert>
  );
}
