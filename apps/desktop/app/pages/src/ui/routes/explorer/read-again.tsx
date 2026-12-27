import { useQuery } from '@tanstack/react-query';
import { RotateCw } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useId, useState } from 'react';
import type { AgainList } from '../../../read-again/types';
import { RecordLink } from '../../components/record-link';
import { useI18n } from '../../i18n';
import { readAgainQuery, useReadAgain } from '../../read-again-api';
import { Dot } from './status';

/** One quiet line, only when files that an older version of Lumen read would give another text now. */
export function ReadAgainLine() {
  const { t, language } = useI18n();
  const { data } = useQuery(readAgainQuery);
  const { going, busy, run } = useReadAgain();
  const [open, setOpen] = useState(false);
  const list = useId();
  // While Lumen still compares, the number would grow under the pointer.
  if (!data || data.looking && !going) return null;
  const { differ, edited, away, final, paused } = data;
  const wrong = away.files.filter(({ dates }) => dates).length;
  // Files that only the person's own changes keep from it need nothing, so they alone are no reason for a line.
  if (!going && !differ.n && !wrong) return null;
  const n = (count: number) => count.toLocaleString(language);
  return (
    <div className="rounded-lg border bg-card px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Dot color="var(--warning)" />
        <div className="min-w-0 flex-1 basis-56">
          <p aria-live="polite">{going ? t('again.going', { n: n(going.done), all: n(going.all) }) : differ.n ? t('again.some', { n: n(differ.n) }) : t('again.wrong', { n: n(wrong) })}</p>
          {/* Before the press, because it cannot be found out afterwards. */}
          {!going && final > 0 && <p className="text-muted-foreground">{t('again.final', { n: n(final) })}</p>}
          {!going && paused > 0 && <p className="text-muted-foreground">{t('again.paused', { n: n(paused) })}</p>}
        </div>
        <span className="flex gap-1 max-sm:w-full max-sm:justify-end">
          <Button size="sm" variant="ghost" className="h-8" aria-expanded={open} aria-controls={list} onClick={() => setOpen(!open)}>{t(open ? 'again.hide' : 'again.show')}</Button>
          {Boolean(going || differ.n) && <Button size="sm" variant="outline" className="h-8" disabled={busy} onClick={() => run()}><RotateCw aria-hidden="true" />{t('again.do')}</Button>}
        </span>
      </div>
      <div id={list} hidden={!open} className="mt-3 space-y-3 border-t pt-3">
        {differ.n > 0 && <Files list={differ} text={[t('again.hint'), !final && t('again.canUndo')].filter(Boolean).join(' ')} />}
        {edited.n > 0 && <Files list={edited} text={t('again.edited')} />}
        {away.n > 0 && <Files list={away} text={t('again.away')} />}
      </div>
    </div>
  );
}

function Files({ list, text }: { list: AgainList; text: string }) {
  const { t, language } = useI18n();
  return (
    <section className="space-y-1.5">
      <p className="text-muted-foreground">{text}</p>
      <ul className="max-h-64 space-y-1 overflow-y-auto">
        {list.files.map(({ id, name, record }) => <li key={id} className="flex min-w-0"><RecordLink record={{ ...record, title: name }} className="min-h-6" /></li>)}
        {list.n > list.files.length && <li className="text-muted-foreground">{t('again.more', { n: (list.n - list.files.length).toLocaleString(language) })}</li>}
      </ul>
    </section>
  );
}
