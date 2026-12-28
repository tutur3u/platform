import { lazy, Suspense, useCallback, useMemo, useState } from 'react';
import { useI18n } from '../../i18n';
import { ALL, groupMoments } from '../../lib/entry/groups';
import { linkTargets, type Part, readParts } from '../../lib/entry/parts';
import { readViews, type View, writeView } from '../../lib/entry/views';
import { Loading } from '../loading';
import { Markdown } from '../markdown';
import { BlockView } from './block-view';
import { EntryContext } from './context';
import './entry.css';
import { ChartOptions, chartLooks, ShowAs, TimelineOptions } from './show-as';
import { EntryTimeline } from './timeline';

const EntryChart = lazy(() => import('./chart'));

/**
 * The long text of an entry as it is read. Parts that hold dates or numbers can also be drawn.
 * How a part is shown is remembered for the entry; its text is never changed here.
 */
export function EntryBody({ entry, field, text }: { entry: string; field: string; text: string }) {
  const { parts, complete } = useMemo(() => {
    const targets = linkTargets(text);
    const read = readParts(text).map((part) => part.type === 'dates' ? { ...part, items: part.items.map((item) => ({ ...item, text: targets(item.text) })) } : part);
    return { parts: read, complete: targets };
  }, [text]);
  const [views, setViews] = useState(() => readViews(entry));
  const change = useCallback((key: string, view: View | null) => setViews(writeView(entry, key, view)), [entry]);
  if (parts.every((part) => part.type === 'text')) return <Markdown text={text} record />;
  return (
    <div className="entry-body min-w-0">
      {parts.map((part, at) => {
        if (part.type === 'text') return part.raw.trim() ? <Markdown key={at} text={complete(part.raw)} record /> : null;
        const key = `${field}.${part.key}`;
        if (part.type === 'block') return <BlockView key={key} block={part.block} path={key} />;
        return <DrawnPart key={key} part={part} written={complete(part.raw)} view={views[key]} onChange={(view) => change(key, view)} />;
      })}
    </div>
  );
}

function DrawnPart({ part, written, view, onChange }: {
  part: Extract<Part, { type: 'dates' | 'numbers' }>; written: string; view?: View; onChange: (view: View | null) => void;
}) {
  const { t } = useI18n();
  const [shown, setShown] = useState<{ open: boolean }>();
  if (part.type === 'dates') {
    const timeline = view?.as === 'timeline' ? view : undefined;
    const folds = timeline && groupMoments(part.items, timeline.group)[0]?.key !== ALL;
    return (
      <div className="entry-part space-y-1">
        <ShowAs plain="list" looks={['timeline']} first="timeline" view={timeline} onChange={onChange}
          options={timeline && ((close) => <TimelineOptions view={timeline} onChange={onChange} onFold={folds ? (open) => { setShown({ open }); close(); } : undefined} />)} />
        {timeline ? <EntryTimeline items={part.items} group={timeline.group} oldest={timeline.oldest} name={t('entry.view.timeline')} shown={shown} /> : <Markdown text={written} record />}
      </div>
    );
  }
  const chart = view && view.as !== 'timeline' ? view : undefined;
  return (
    <div className="entry-part space-y-2">
      <ShowAs plain="table" {...chartLooks(part.table)} view={chart} onChange={onChange}
        options={chart && part.table.series.length > 1 ? () => <ChartOptions table={part.table} view={chart} onChange={onChange} /> : undefined} />
      {chart ? <Suspense fallback={<Loading />}><EntryChart table={part.table} view={chart} /></Suspense> : <Markdown text={written} record />}
    </div>
  );
}

/** The body of one entry, with what its blocks need to know about it. */
export function EntryPlaceBody({ entry, collection, field, text }: { entry: string; collection?: string; field: string; text: string }) {
  const place = useMemo(() => ({ entry, collection, depth: 0 }), [entry, collection]);
  return <EntryContext value={place}><EntryBody entry={entry} field={field} text={text} /></EntryContext>;
}
