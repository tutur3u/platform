import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { percentDone } from '../lib/work-view';
import { useWork } from '../work-api';
import { useImportWords } from '../routes/explorer/import-parts';
import { WorkIcon } from './work-icon';

/** Says in a chat that files are still being read, and leads to the page that shows it. Nothing of it is there once they are read. */
export function ReadingLine() {
  const { t, number, files } = useImportWords();
  const { jobs } = useWork();
  const reading = jobs.filter(({ kind, state }) => kind === 'read' && (state === 'working' || state === 'waiting'));
  const job = reading.find(({ state }) => state === 'working') ?? reading[0];
  const [seen, setSeen] = useState(false);
  if (job && !seen) setSeen(true);
  // Its room stays until the chat is opened again, so the questions below do not move away from under a click.
  if (!job) return seen && <p aria-hidden="true" className="min-h-6" />;
  const { done, total } = job;
  return (
    <p data-reading-line="" className="flex min-h-6 flex-wrap items-center justify-center gap-x-2 text-sm tabular-nums">
      <WorkIcon sign="working" percent={percentDone(job)} />
      <span>{total === undefined || done === undefined ? t('importing.chatSoon') : t('importing.chat', { done: number(done), files: files(total) })}</span>
      <Link to="/explorer/sources/$sourceId" params={{ sourceId: job.id.slice('read:'.length) }} className="rounded-sm font-medium text-foreground underline underline-offset-2">{t('importing.watch')}</Link>
    </p>
  );
}
