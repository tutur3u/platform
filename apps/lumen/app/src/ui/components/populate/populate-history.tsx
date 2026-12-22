import { ChevronRight, Trash2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import { forgetRuns, readRuns, type PopulateRunRecord, type PreferenceStore } from '../../lib/populate/provenance';
import type { Collection } from '../../types';
import { PopulateSummary } from './populate-summary';
import { usePopulateText } from './use-populate-text';

/** Earlier runs kept on this computer, each with its provider, model and research summary. */
export function PopulateHistory({ collections, store }: { collections: Map<string, Collection>; store: PreferenceStore }) {
  const { p, language } = usePopulateText();
  const [runs, setRuns] = useState(() => readRuns(store));
  const [open, setOpen] = useState<PopulateRunRecord | null>(null);
  const when = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' });

  if (open) {
    return (
      <div className="space-y-3">
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(null)}>{p('populate.recent')}</Button>
        <PopulateSummary summary={open.summary} reason={open.reason} provider={open.provider} model={open.model} collections={collections} />
      </div>
    );
  }
  if (!runs.length) return <p className="rounded-lg border border-dashed p-4 text-muted-foreground text-sm">{p('populate.recentEmpty')}</p>;
  return (
    <div className="space-y-3">
      <ul className="divide-y rounded-lg border">
        {runs.map((run) => (
          <li key={run.id}>
            <button type="button" className="flex w-full min-w-0 items-center gap-3 px-3 py-2 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none" onClick={() => setOpen(run)}>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-sm">{p('populate.recentItem', { kept: run.summary.counts.kept, model: run.model })}</span>
                <span className="block truncate text-muted-foreground text-xs">{when.format(run.finishedAt)} · {p(`populate.reason.${run.reason}`)}</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <Button type="button" variant="ghost" size="sm" onClick={() => { forgetRuns(store); setRuns([]); }}>
        <Trash2 aria-hidden="true" />
        {p('populate.forget')}
      </Button>
    </div>
  );
}
