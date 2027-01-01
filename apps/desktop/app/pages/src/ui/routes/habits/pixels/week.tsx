import { Pencil } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../../../i18n';
import { showDate } from '../../../lib/dates';
import { wordsFor } from '../amounts';
import type { Send } from '../log-dialog';
import { Hint, LEVELS, MoodTile, levelWord } from './faces';

/** One day of the week above the moods. `day` is the one that the page shows. */
export function MoodOn({
  date,
  day,
  level,
  open,
}: {
  date: string;
  day: string;
  level: number | undefined;
  open: () => void;
}) {
  const { language } = useI18n();
  const word = level ? levelWord(level, language) : wordsFor(language).nothing;
  return (
    <Hint
      says={
        <>
          <span className="block">{showDate(date, language)}</span>
          <span className="block font-semibold">{word}</span>
        </>
      }
    >
      <button
        type="button"
        aria-label={`${showDate(date, language)}, ${word}`}
        aria-haspopup="dialog"
        className="grid size-9 place-items-center rounded-xl outline-none hover:bg-muted"
        onClick={open}
      >
        <MoodTile
          level={level}
          className={cn(date === day && 'ring-2 ring-foreground ring-offset-1 ring-offset-card')}
        />
      </button>
    </Hint>
  );
}

/** One press on a face is enough. Once there is a mood, it stands here and can be changed. */
export function MoodPress({
  level,
  day,
  send,
  log,
}: {
  /** 0 while nothing is logged. */
  level: number;
  day: string;
  send: Send;
  log: () => void;
}) {
  const { language } = useI18n();
  const t = wordsFor(language);
  const now = useRef<HTMLButtonElement>(null);
  const pressed = useRef(false);
  const [busy, wait] = useState(false);
  // The pressed face goes away, so the keyboard goes on with what took its place.
  useLayoutEffect(() => {
    if (level && pressed.current && document.activeElement === document.body) now.current?.focus();
    pressed.current = false;
  }, [level]);
  async function choose(value: number) {
    if (busy) return;
    wait(true);
    pressed.current = true;
    // The page says so itself if this can't be saved.
    if (!(await send({ type: 'set', habit: 'mood', day, value }))) pressed.current = false;
    wait(false);
  }
  if (level) {
    const word = levelWord(level, language);
    return (
      <Button
        ref={now}
        size="sm"
        variant="outline"
        aria-haspopup="dialog"
        aria-label={`${t.change}: ${word}`}
        className="pl-1.5"
        onClick={log}
      >
        <MoodTile level={level} className="size-6" />
        {word}
        <Pencil aria-hidden="true" className="size-3.5 text-muted-foreground" />
      </Button>
    );
  }
  return (
    <>
      <Button size="sm" variant="secondary" aria-haspopup="dialog" className="@3xl:hidden" onClick={log}>
        {t.checkIn}
      </Button>
      <div role="group" aria-label={t.rate} aria-busy={busy} className="hidden @3xl:flex">
        {LEVELS.map((value) => (
          <Hint key={value} says={levelWord(value, language)}>
            <button
              type="button"
              aria-label={levelWord(value, language)}
              aria-disabled={busy || undefined}
              className="grid size-9 place-items-center rounded-xl outline-none hover:bg-muted aria-disabled:opacity-60"
              onClick={() => void choose(value)}
            >
              <MoodTile level={value} />
            </button>
          </Hint>
        ))}
      </div>
    </>
  );
}
