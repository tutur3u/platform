import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { toast } from '@tuturuuu/ui/sonner';
import { cn } from '@tuturuuu/utils/format';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AddData, type IntakeDraft } from '../../components/add-data';
import { Page } from '../../components/page';
import { useTakeDropped } from '../../components/source-intake';
import { useI18n } from '../../i18n';
import { droppedItems, hasSources } from '../../lib/dropped-items';
import { slidesInExplorer } from '../../lib/sliding-mark';
import { droppedFiles, MAX_FILES } from '../../lib/import-files';
import { improveQuery, waitingTotal } from '../../improve-api';
import { sourcesQuery } from '../../mind-api';
import { AddMenu } from './add-menu';
import type { FrameSearch } from './search';
import { DatasetMenu, tabClass, tabOff, tabOn, type ListView } from './dataset-menu';
import { StatusStrip } from './status-strip';

const TABS = [
  { id: 'sources', to: '/explorer/sources', label: 'auto.sources' },
  { id: 'activity', to: '/explorer/activity', label: 'ex.activity' },
] as const;
/** When a tab that the keyboard was on went away with its page. The next page draws the tabs anew. */
let keyboardLeft = 0;
export type ExplorerTab = 'records' | (typeof TABS)[number]['id'];

/** What every part of Explorer shares: its title, Autopilot and the way between the parts. */
export function ExplorerFrame({ tab, collection, view, search, intake, fill = false, children }: {
  tab: ExplorerTab; collection?: string; search: FrameSearch;
  /** How the records are shown, so the list can mark the saved view that matches. */
  view?: ListView;
  /** Whether pasting or dropping anywhere on the page adds data. Off while the page shows a dialog of its own. */
  intake: boolean; 
  /** The page is as tall as the window and its records scroll inside it. */
  fill?: boolean; children: ReactNode;
}) {
  const { t, errorMessage } = useI18n();
  const navigate = useNavigate();
  const [draft, setDraft] = useState<IntakeDraft>();
  const take = useTakeDropped();
  const problems = useQuery(sourcesQuery).data?.sources.filter((source) => source.files.failed || (source.error && source.error !== 'mind_truncated')).length ?? 0;
  // Elsewhere the number may be a little older: finding it reads every record.
  const summary = useQuery({ ...improveQuery, refetchInterval: tab === 'activity' ? 15_000 : 60_000 }).data;
  const waits = summary ? waitingTotal(summary) : 0;
  const update = (part: FrameSearch) => void navigate({ to: '.', search: (before) => ({ ...before, ...part }), replace: true });
  const ready = intake && !draft && !search.add && !search.autopilot;

  useEffect(() => {
    if (!ready) return;
    const paste = (event: ClipboardEvent) => {
      if (event.defaultPrevented || document.querySelector('[role=dialog][data-state=open]') ||
        (event.target instanceof Element && event.target.closest('input, textarea, [contenteditable]')) || !event.clipboardData) return;
      const files = [...event.clipboardData.files];
      const text = event.clipboardData.getData('text/plain');
      if (!files.length && !text.trim()) return;
      event.preventDefault();
      setDraft(files.length ? { files } : { text });
    };
    document.addEventListener('paste', paste);
    return () => document.removeEventListener('paste', paste);
  }, [ready]);

  // Another part of Explorer starts at its top. An effect of the part itself may then scroll further.
  const section = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const part = section.current;
    part?.closest('main')?.scrollTo(0, 0);
    // The keyboard stays on the tabs, so the next Tab or Enter goes on from there.
    if (keyboardLeft && performance.now() - keyboardLeft < 1000) part?.querySelector<HTMLElement>('[data-frame-end] [aria-current="page"]')?.focus({ preventScroll: true });
    keyboardLeft = 0;
    return () => {
      const held = document.activeElement;
      if (held?.closest('[data-frame-end]') && part?.contains(held) && held.matches(':focus-visible')) keyboardLeft = performance.now();
    };
  }, []);

  return (
    <section ref={section} className={cn('min-h-full min-w-0', fill && 'h-full')}
      onDragOver={(event) => { if (ready && event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
      onDrop={(event) => {
        if (!ready || event.defaultPrevented || !event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        // Whole folders and zips are sources. Their page shows how far each is.
        if (hasSources(event.dataTransfer)) {
          void take(droppedItems(event.dataTransfer));
          void navigate({ to: '/explorer/sources' });
          return;
        }
        void droppedFiles(event.dataTransfer, () => toast.warning(t('read.fifty', { n: MAX_FILES }), { duration: 20_000 })).then((files) => setDraft({ files }), (error) => toast.error(errorMessage(error)));
      }}>
      <Page steady className={cn('flex flex-col gap-4', fill ? 'h-full' : 'pb-24 md:pb-24')}>
        <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2">
          <h1 className="mr-auto font-semibold text-2xl tracking-tight">{t('nav.explorer')}</h1>
          <AddMenu collection={collection} onForm={() => setDraft({})} />
          <StatusStrip summary={summary} open={search.autopilot === true} onOpenChange={(open) => update({ autopilot: open || undefined })} />
        </header>
        <nav ref={slidesInExplorer} data-frame-end="" aria-label={t('nav.explorer')} className="flex shrink-0 gap-5 border-b">
          <DatasetMenu here={tab === 'records'} collection={collection} view={view} />
          {TABS.map(({ id, to, label }) => (
            <Link key={id} to={to} aria-current={tab === id ? 'page' : undefined}
              className={cn(tabClass, 'gap-1.5 rounded-t-sm pb-2', tab === id ? tabOn : tabOff)}>
              {t(label)}
              {id === 'sources' && problems > 0 && <span className="rounded-md bg-destructive/10 px-1.5 text-destructive text-xs tabular-nums" title={t('ex.problems', { n: problems })}>
                <span aria-hidden="true">{problems}</span><span className="sr-only">{t('ex.problems', { n: problems })}</span></span>}
              {id === 'activity' && waits > 0 && <span className="rounded-md bg-secondary px-1.5 text-secondary-foreground text-xs tabular-nums" title={t('improve.waitingN', { n: waits })}>
                <span aria-hidden="true">{waits}</span><span className="sr-only">{t('improve.waitingN', { n: waits })}</span></span>}
            </Link>
          ))}
        </nav>
        {/* One box that stays while its data arrives, so the movement of the page does not end with what waited there. */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">{children}</div>
      </Page>
      <AddData draft={draft ?? (search.add ? {} : undefined)} collection={collection}
        close={() => { setDraft(undefined); if (search.add) update({ add: undefined }); }}
        onReview={(input) => { setDraft(undefined); void navigate({ to: '/explorer/sources', search: { input } }); }} />
    </section>
  );
}
