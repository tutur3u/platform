'use client';

import { ChevronDown, ChevronUp } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { MiraMark } from './mira-mark';

export type MiraCaptionLine = { text: string; at: number };

const HISTORY = 6;
/** A caption stays on the collapsed strip this long after it arrives. */
export const MIRA_CAPTION_LINGER_MS = 8_000;

/**
 * Keeps a short history across renders: the room state holds only the
 * latest few captions and clears them when Mira leaves.
 */
function useCaptionHistory(captions: readonly MiraCaptionLine[]) {
  const [history, setHistory] = useState<MiraCaptionLine[]>([]);
  const [seen, setSeen] = useState<number>();
  const latest = captions.at(-1);
  if (latest && latest.at !== seen) {
    setSeen(latest.at);
    setHistory((lines) => mergeCaptions(lines, captions));
  }
  return history;
}

export function mergeCaptions(
  lines: readonly MiraCaptionLine[],
  incoming: readonly MiraCaptionLine[]
) {
  const byTime = new Map(lines.map((line) => [line.at, line]));
  for (const line of incoming) byTime.set(line.at, line);
  return [...byTime.values()].sort((a, b) => a.at - b.at).slice(-HISTORY);
}

/** True while `at` is within the linger window; re-renders when it lapses. */
function useFresh(at: number | undefined) {
  const [, expire] = useState(0);
  const left = at === undefined ? 0 : at + MIRA_CAPTION_LINGER_MS - Date.now();
  useEffect(() => {
    if (left <= 0) return;
    const timer = setTimeout(() => expire((n) => n + 1), left);
    return () => clearTimeout(timer);
  }, [left]);
  return left > 0;
}

/**
 * One slim strip at the bottom centre of the stage for Mira's spoken
 * captions. It shows the latest line with who is speaking and expands on tap
 * into a short history. It hides itself when nothing has been said recently,
 * so it never sits over the stage for long.
 *
 * Only Mira's own speech is captioned: it is already audible to everyone in
 * the call. Participants' speech is never shown here; the private "listening
 * to you" cue appears only for the person whose consented microphone Mira is
 * hearing.
 */
export function MiraCaptionStrip({
  captions,
  speaking,
  hearingYou,
}: {
  captions: readonly MiraCaptionLine[];
  speaking: boolean;
  hearingYou: boolean;
}) {
  const t = useTranslations('meet.live.captions');
  const [expanded, setExpanded] = useState(false);
  const history = useCaptionHistory(captions);
  const latest = history.at(-1);
  const fresh = useFresh(latest?.at);
  const showLatest = Boolean(latest) && (fresh || speaking);
  if (!expanded && !showLatest && !hearingYou) return null;

  return (
    <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex justify-center">
      <section
        aria-label={t('label')}
        data-testid="mira-caption-strip"
        data-expanded={expanded}
        className={cn(
          'pointer-events-auto flex w-full max-w-md flex-col overflow-hidden border bg-background/95 text-foreground shadow-lg backdrop-blur-sm motion-safe:transition-all sm:max-w-lg',
          expanded ? 'rounded-xl' : 'rounded-full'
        )}
      >
        {expanded && (
          <ol
            data-slot="mira-caption-history"
            className="flex max-h-40 flex-col gap-1.5 overflow-y-auto px-3 pt-2.5 text-sm"
          >
            {history.length === 0 ? (
              <li className="text-muted-foreground">{t('empty')}</li>
            ) : (
              history.map((line) => (
                <li key={line.at} className="flex min-w-0 gap-1.5">
                  <span className="shrink-0 font-medium text-dynamic-purple">
                    {t('speaker_mira')}
                  </span>
                  <span className="wrap-break-word min-w-0">{line.text}</span>
                </li>
              ))
            )}
          </ol>
        )}
        <div className="flex min-w-0 items-center gap-2 py-1 pr-1 pl-2">
          <MiraMark size={18} />
          <p
            aria-live="polite"
            data-slot="mira-caption-latest"
            className="min-w-0 flex-1 truncate text-sm"
          >
            {hearingYou && !(speaking && showLatest) ? (
              <>
                <span className="font-medium">{t('speaker_you')}</span>{' '}
                <span className="text-muted-foreground">
                  {t('hearing_you')}
                </span>
              </>
            ) : showLatest && latest ? (
              <>
                <span className="font-medium text-dynamic-purple">
                  {t('speaker_mira')}
                </span>{' '}
                <span>{latest.text}</span>
              </>
            ) : (
              <span className="text-muted-foreground">{t('label')}</span>
            )}
          </p>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-7 shrink-0 pointer-coarse:size-9"
            aria-expanded={expanded}
            aria-label={t(expanded ? 'collapse' : 'expand')}
            title={t(expanded ? 'collapse' : 'expand')}
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded ? (
              <ChevronDown aria-hidden className="size-4" />
            ) : (
              <ChevronUp aria-hidden className="size-4" />
            )}
          </Button>
        </div>
      </section>
    </div>
  );
}
