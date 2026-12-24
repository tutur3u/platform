import { useQuery } from '@tanstack/react-query';
import { Code, CodeXml } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { readingQuery } from '../import-api';
import { addGroups } from '../lib/adding-files';
import { askAgain, takeCode, useDroppedCode } from '../lib/dropped-code';
import { leftOut } from '../lib/left-out';
import { mindStatusQuery, useMindChanged } from '../mind-api';
import { useSayAdded } from './source-intake';

interface Asked { id: string; name: string; n: number; dropped: boolean }

/**
 * Asks where a folder or zip was added whether its code is read too, with how many files that are. Several stand in one box,
 * each named with its number. Nothing but a press on Read is a yes, and only for those that stood there then.
 * With `source` or `dropped`, the name of a dropped folder, it asks about that one alone.
 */
export function CodeQuestions({ source, dropped }: { source?: string; dropped?: string }) {
  const { t, language, errorMessage } = useI18n();
  const changed = useMindChanged();
  const say = useSayAdded();
  const [busy, setBusy] = useState(false);
  const reading = useQuery(readingQuery).data?.sources ?? [];
  const paused = useQuery(mindStatusQuery).data?.settings.running === false;
  const waiting = useDroppedCode();
  const one = source !== undefined || dropped !== undefined;
  const asked: Asked[] = [
    ...reading.filter(({ id, code }) => code > 0 && (!one || id === source)).map(({ id, name, code }) => ({ id, name, n: code, dropped: false })),
    ...waiting.filter(({ name }) => !one || name === dropped).map(({ id, name, files }) => ({ id, name, n: files.length, dropped: true })),
  ];
  if (!asked.length) return null;
  const number = (value: number) => value.toLocaleString(language);

  const add = async (id: string) => {
    const code = takeCode(id);
    if (!code) return;
    const { name, files, over } = code;
    for (const said of leftOut({ over }, name, t)) toast.warning(said, { duration: 30_000 });
    const left = new Set(files);
    // Those that were added are not asked about again, or a second yes would add them twice.
    try { say(await addGroups([{ name, files, over }], (file) => left.delete(file))); } catch (error) { askAgain({ ...code, files: [...left], over: 0 }); toast.error(errorMessage(error), { description: name }); }
    void changed();
  };
  const answer = async (items: readonly Asked[], read: boolean) => {
    setBusy(true);
    let look = false;
    for (const { id, name, dropped } of items) {
      if (dropped) { if (read) void add(id); else takeCode(id); continue; }
      try {
        await api(`/api/mind/sources/${encodeURIComponent(id)}/code`, { method: 'POST', body: { read } });
        look ||= read;
      } catch (error) { toast.error(errorMessage(error), { description: name }); }
    }
    // Also while Autopilot is paused, which then does nothing else. The code is read in the next look anyway.
    if (look) await api('/api/mind/read', { method: 'POST' }).catch(() => {});
    await changed();
    setBusy(false);
  };
  const buttons = (items: readonly Asked[], [leave, yes]: [string, string], of?: string) => <div className="flex flex-wrap gap-2">
    <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label={of && `${leave}: ${of}`} onClick={() => void answer(items, false)}>{leave}</Button>
    <Button type="button" size="sm" variant="outline" disabled={busy} aria-label={of && `${yes}: ${of}`} onClick={() => void answer(items, true)}><Code aria-hidden="true" />{yes}</Button>
  </div>;
  const words: [string, string] = [t('code.leave'), t('read.code')];
  const total = asked.reduce((sum, { n }) => sum + n, 0);
  const several = asked.length > 1;
  return (
    <section aria-label={t('code.title')} data-code-question="" className="space-y-3 rounded-lg border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <CodeXml aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1 basis-56">
          <h3 className="font-medium wrap-anywhere">{several ? t('code.askAll', { n: number(asked.length) }) : t('code.askIn', { name: asked[0]!.name })}</h3>
          <p className="text-muted-foreground">{t('code.count', { n: number(total) })} {t('code.askHint')}{asked.some(({ dropped }) => dropped) && ` ${t('code.droppedHint')}`}{paused && ` ${t('code.pausedHint')}`}</p>
        </div>
        {buttons(asked, several ? [t('code.leaveAll'), t('code.all', { n: number(asked.length) })] : words)}
      </div>
      {several && <ul className="max-h-72 divide-y overflow-y-auto rounded-md border">{asked.map((item) => <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
        <p className="min-w-0 flex-1 basis-40 wrap-anywhere">{item.name}</p><span className="text-muted-foreground tabular-nums">{t('code.count', { n: number(item.n) })}</span>
        {buttons([item], words, item.name)}
      </li>)}</ul>}
    </section>
  );
}
