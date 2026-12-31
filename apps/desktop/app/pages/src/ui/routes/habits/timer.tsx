import { Play, Square } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { type Book, change } from '../../../../../src/shared/habits';
import { useI18n } from '../../i18n';
import { useMinute } from '../../relative-times';
import { amount, wordsFor } from './amounts';
import type { Send } from './log-dialog';

export function elapsedOf(started: number) {
  return Math.floor((Date.now() - started) / 60000);
}

/** The first button stays the same one while it starts and stops, so the keyboard stays on it. */
export function Timer({
  book,
  send,
  discard,
  enter,
}: {
  book: Book;
  send: Send;
  discard: () => void;
  /** For a timer that cannot be saved as it is. */
  enter: () => void;
}) {
  useMinute();
  const { language } = useI18n();
  const t = wordsFor(language);
  const running = book.started !== null;
  const elapsed = running ? elapsedOf(book.started ?? 0) : 0;
  let fits = true;
  if (running && elapsed)
    try {
      change(book, { type: 'stop' }, new Date(), 'check');
    } catch {
      fits = false;
    }
  const early = running && !elapsed;
  return (
    <>
      <Button
        size="sm"
        variant={running ? 'default' : 'outline'}
        aria-disabled={early || undefined}
        className="tabular-nums aria-disabled:opacity-60"
        title={early ? t.oneMinute : undefined}
        onClick={() => {
          if (early) return;
          if (!fits) enter();
          else void send(running ? { type: 'stop' } : { type: 'start' });
        }}
      >
        {running ? <Square aria-hidden="true" /> : <Play aria-hidden="true" />}
        {!running
          ? t.start
          : fits
            ? `${t.stop} · ${amount({ id: 'focus', kind: 'time' }, elapsed, language)}`
            : t.enterTime}
      </Button>
      {running && (
        <Button
          size="sm"
          variant="ghost"
          aria-label={t.cancel}
          title={t.cancel}
          onClick={discard}
        >
          {t.drop}
        </Button>
      )}
    </>
  );
}
