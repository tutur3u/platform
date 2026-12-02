'use client';

import { transcriptNoiseKind } from '@tuturuuu/ai/meetings/transcript-noise';
import { Copy, Download, EarOff, Search } from '@tuturuuu/icons';
import {
  isTranscriptQuiet,
  TranscriptNoiseToggle,
  transcriptNoisePreferenceKey,
  useTranscriptNoise,
} from '@tuturuuu/meet-core/features/meeting-ai/meeting-transcript';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef } from 'react';
import {
  filterTranscriptLines,
  formatTimestamp,
  type TranscriptLine,
  transcriptFileName,
  transcriptToMarkdown,
  transcriptToPlainText,
} from './transcript-lines';

export type TranscriptFocus = { lineId: string; nonce: number } | null;

export function MeetingTranscriptTab({
  accountId,
  title,
  lines,
  query,
  onQueryChange,
  focus,
}: {
  accountId?: string;
  title: string;
  lines: TranscriptLine[];
  query: string;
  onQueryChange: (query: string) => void;
  focus: TranscriptFocus;
}) {
  const t = useTranslations('meet.notes_page');
  const aiT = useTranslations('meet.ai');
  const container = useRef<HTMLOListElement>(null);
  const { showNoise, setShowNoise } = useTranscriptNoise(
    transcriptNoisePreferenceKey(accountId ?? 'local')
  );
  const hasNoise = lines.some((line) =>
    isTranscriptQuiet(line.status, line.text)
  );
  const visible = useMemo(
    () =>
      filterTranscriptLines(
        showNoise
          ? lines
          : lines.filter((line) => !isTranscriptQuiet(line.status, line.text)),
        query
      ),
    [lines, query, showNoise]
  );
  const searching = Boolean(query.trim());
  const focusedLineId = focus?.lineId;
  const rows = useMemo(
    () => transcriptRows(visible, showNoise && !searching, focusedLineId),
    [visible, showNoise, searching, focusedLineId]
  );
  const focusedRowId = rows.find(({ focused }) => focused)?.line.id;
  const hasText = lines.some((line) => line.text);

  useEffect(() => {
    if (!focus || !focusedRowId) return;
    const target =
      container.current?.querySelector<HTMLElement>('[data-focused]');
    target?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    target?.focus({ preventScroll: true });
  }, [focus, focusedRowId]);

  const copy = () => {
    void navigator.clipboard
      .writeText(transcriptToPlainText(lines, t('speaker_unknown')))
      .then(() => toast.success(t('copied')))
      .catch(() => toast.error(t('copy_failed')));
  };
  const exportMarkdown = () => {
    const blob = new Blob(
      [transcriptToMarkdown(title, lines, t('speaker_unknown'))],
      { type: 'text/markdown;charset=utf-8' }
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = transcriptFileName(title);
    link.click();
    URL.revokeObjectURL(url);
  };

  if (!lines.length)
    return (
      <p className="py-8 text-center text-muted-foreground text-sm">
        {t('transcript_empty')}
      </p>
    );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label={t('search_label')}
            className="pl-9"
            placeholder={t('search_placeholder')}
            type="search"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
          />
        </div>
        <Button disabled={!hasText} variant="outline" onClick={copy}>
          <Copy className="h-4 w-4" />
          {t('copy')}
        </Button>
        <Button disabled={!hasText} variant="outline" onClick={exportMarkdown}>
          <Download className="h-4 w-4" />
          {t('export')}
        </Button>
      </div>
      {hasNoise && (
        <TranscriptNoiseToggle
          showNoise={showNoise}
          setShowNoise={setShowNoise}
        />
      )}
      {searching ? (
        <output className="block text-muted-foreground text-xs">
          {t('search_results', { count: visible.length })}
        </output>
      ) : null}
      <ol
        ref={container}
        aria-label={t('tab_transcript')}
        className="max-h-[32rem] space-y-1 overflow-y-auto pr-1"
      >
        {rows.map(({ line, silenceUntil, focused }) => {
          const time = formatTimestamp(line.startSeconds);
          if (line.status === 'failed')
            return (
              <li
                key={line.id}
                className="grid grid-cols-[4rem_1fr] items-center gap-3 p-2 text-muted-foreground text-xs"
              >
                <time className="tabular-nums">{time}</time>
                <span className="flex items-center gap-1.5">
                  <EarOff aria-hidden className="size-3.5 shrink-0" />
                  {t('line_missing')}
                </span>
              </li>
            );
          const focusAttributes = {
            'data-line-id': line.id,
            'data-focused': focused || undefined,
            tabIndex: -1,
          };
          const focusRing = focused && 'bg-primary/10 ring-1 ring-primary';
          if (silenceUntil !== null) {
            const end = formatTimestamp(silenceUntil);
            return (
              <li
                key={line.id}
                {...focusAttributes}
                className={cn(
                  'grid grid-cols-[4rem_1fr] items-center gap-3 rounded-lg p-2 text-muted-foreground text-xs outline-none',
                  focusRing
                )}
              >
                <time className="tabular-nums">{time}</time>
                <span>
                  {t('line_silence')}
                  {time !== end && ` · ${aiT('noise_until', { time: end })}`}
                </span>
              </li>
            );
          }
          return (
            <li
              key={line.id}
              {...focusAttributes}
              className={cn(
                'grid grid-cols-[4rem_1fr] gap-3 rounded-lg p-2 text-sm outline-none',
                focusRing
              )}
            >
              <time className="pt-0.5 font-mono text-muted-foreground text-xs tabular-nums">
                {time}
              </time>
              <div className="min-w-0">
                <p className="break-words font-medium">
                  {line.speaker ?? t('speaker_unknown')}
                  {line.kind === 'shared_audio' ? (
                    <span className="ml-2 font-normal text-muted-foreground text-xs">
                      {t('speaker_shared_audio')}
                    </span>
                  ) : null}
                </p>
                <p
                  className={cn(
                    'whitespace-pre-wrap break-words',
                    !line.text && 'text-muted-foreground italic'
                  )}
                >
                  {line.text || t(lineStatusKey(line.status))}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function transcriptRows(
  lines: TranscriptLine[],
  foldSilence: boolean,
  focusedLineId: string | undefined
) {
  const rows: {
    line: TranscriptLine;
    silenceUntil: number | null;
    focused: boolean;
  }[] = [];
  for (const line of lines) {
    const focused = line.id === focusedLineId;
    const silent =
      foldSilence &&
      line.status === 'completed' &&
      (!line.text || transcriptNoiseKind(line.text) === 'silence');
    const previous = rows.at(-1);
    if (silent && previous && previous.silenceUntil !== null) {
      previous.silenceUntil = line.startSeconds;
      previous.focused ||= focused;
    } else {
      rows.push({
        line,
        silenceUntil: silent ? line.startSeconds : null,
        focused,
      });
    }
  }
  return rows;
}

function lineStatusKey(status: string) {
  if (status === 'processing') return 'line_processing';
  if (status === 'failed') return 'line_missing';
  return 'line_silence';
}
