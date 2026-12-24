import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Boxes, ChevronDown, Link2, MessageCircleQuestion } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { type ReactNode, useId, useState } from 'react';
import type { ImportOutcome } from '../../../mind/import-outcome';
import type { ImportReport } from '../../../mind/import-report';
import { CollectionIcon } from '../../components/collection-icon';
import { QuestionButtons } from '../../components/question-buttons';
import { useI18n } from '../../i18n';
import { collectionsQuery } from '../../import-page-api';
import { counted } from '../../lib/counted';
import { SOURCE } from '../../lib/explorer-query';
import type { StepId } from '../../lib/import-path';
import { ImportFlow } from './import-flow';
import { useImportWords } from './import-parts';
import { useDoneBy } from './import-steps';
import type { ImportSearch } from './search';

type Show = (part: Partial<ImportSearch>) => void;
interface Story { report: ImportReport; outcome: ImportOutcome; onShow: Show }

/**
 * What came of an import, told once from top to bottom: what is in the files, what it is connected with, and what to ask now.
 * The number of files read stands above it, so no part says it again.
 */
export function ImportStory({ report, outcome, onShow }: Story) {
  const { t } = useImportWords();
  const id = useId();
  const [open, setOpen] = useState(false);
  const doneBy = useDoneBy(report.source.id);
  return <div className="space-y-4">
    <ol aria-label={t('story.title')} className="divide-y border-t">
      <Found report={report} outcome={outcome} by={doneBy('found')} />
      <Connected report={report} outcome={outcome} by={doneBy('linked')} />
      <Questions outcome={outcome} by={doneBy('ask')} />
    </ol>
    <div className="space-y-4 border-t pt-3">
      <Button size="sm" variant="ghost" className="-ml-2" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <ChevronDown aria-hidden="true" className={cn('transition-transform motion-reduce:transition-none', open && 'rotate-180')} />{t('story.numbers')}</Button>
      {/* Its width is measured once it is there, so it is not kept hidden. */}
      <div id={id} className="empty:hidden">{open && <ImportFlow outcome={outcome} onShow={onShow} />}</div>
    </div>
  </div>;
}

/** `by`: what did it, as recorded for this source. */
type By = { by: string | null };
const Part = ({ step, icon, title, by, children }: By & { step: StepId; icon: ReactNode; title: string; children: ReactNode }) => (
  <li data-story={step} className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 py-4 sm:gap-x-4">
    <span className="pt-1 text-muted-foreground [&>svg]:size-5">{icon}</span>
    <div className="min-w-0 space-y-2.5"><div className="flex flex-wrap items-baseline justify-between gap-x-3"><h3 className="font-semibold text-base tabular-nums">{title}</h3>{by && <p data-done-by className="text-muted-foreground text-xs">{by}</p>}</div>{children}</div>
  </li>
);
const TILE = 'inline-flex min-h-9 max-w-full items-center gap-2 rounded-lg border px-3 py-1.5 text-sm';

/** What is in the files, by type. While each file is one record of one type, that is all that is said, without the number again. */
function Found({ report, outcome: { types }, by }: By & Omit<Story, 'onShow'>) {
  const { t, number } = useImportWords();
  const { collectionName } = useI18n();
  const collections = useQuery(collectionsQuery).data;
  const rows = types.flatMap(({ collectionId, n }) => {
    const collection = collections?.find(({ id }) => id === collectionId);
    return collection ? [{ collection, name: collectionName(collection), n }] : [];
  });
  if (!rows.length) return null;
  const [only] = rows;
  const search = { f: { [SOURCE]: { in: [report.source.id] } } };
  if (rows.length === 1) return <Part step="found" by={by} icon={<Boxes aria-hidden="true" />} title={t('story.one')}>
    <p className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      <Link to="/c/$collectionId" params={{ collectionId: only!.collection.id }} search={search} className={cn(TILE, 'hover:bg-accent')}>
        <CollectionIcon collection={only!.collection} className="size-4 shrink-0 text-muted-foreground" /><span className="truncate" title={only!.name}>{only!.name}</span></Link>
      <span className="min-w-0 flex-1 basis-56 text-muted-foreground">{t('story.oneHint')}</span>
    </p>
  </Part>;
  return <Part step="found" by={by} icon={<Boxes aria-hidden="true" />} title={t('story.types', { n: number(rows.length) })}>
    <ul className="flex flex-wrap gap-2">{rows.map(({ collection, name, n }) => <li key={collection.id} className="max-w-full">
      <Link to="/c/$collectionId" params={{ collectionId: collection.id }} search={search} className={cn(TILE, 'hover:bg-accent')}>
        <CollectionIcon collection={collection} className="size-4 shrink-0 text-muted-foreground" /><span className="truncate" title={name}>{name}</span><span className="font-semibold tabular-nums">{number(n)}</span></Link></li>)}</ul>
  </Part>;
}

function Connected({ report, outcome: { links, records, open }, by }: By & Omit<Story, 'onShow'>) {
  const { t, number, links: words } = useImportWords();
  const { collectionName } = useI18n();
  const collections = useQuery(collectionsQuery).data;
  if (!records.linked && !records.alone) return null;
  const known = links.to.flatMap(({ collectionId, links: n }) => { const collection = collections?.find(({ id }) => id === collectionId); return collection ? [{ collection, n }] : []; });
  const source = report.source.id;
  // While none is connected the title says it for all of them, and their number stands above.
  const rest = records.linked > 0 && records.alone > 0;
  return <Part step="linked" by={by} icon={<Link2 aria-hidden="true" />} title={links.total ? words(links.total) : t('story.noLinks')}>
    {links.total > 0 && <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
      {links.among > 0 && <li>{t('turn.among')} <span className="font-medium tabular-nums">{number(links.among)}</span></li>}
      {known.map(({ collection, n }) => <li key={collection.id} className="inline-flex max-w-full items-center gap-1.5">
        <CollectionIcon collection={collection} className="size-4 shrink-0 text-muted-foreground" /><span className="truncate" title={collectionName(collection)}>{collectionName(collection)}</span><span className="font-medium tabular-nums">{number(n)}</span></li>)}
    </ul>}
    {(records.alone > 0 || open.connect > 0) && <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      {rest && <p className="text-muted-foreground">{t('story.alone', { n: number(records.alone) })}</p>}
      <Button asChild size="sm" variant="outline"><Link to="/graph" search={{ view: 'links', review: 'connect', ...(open.connect > 0 && { source }) }}>
        {open.connect ? t(counted('story.check', open.connect), { n: number(open.connect) }) : t('story.look')}</Link></Button>
    </div>}
  </Part>;
}

/** Questions made from these records. Without one yet, the chat is still a click away. */
function Questions({ outcome: { questions, records }, by }: By & Pick<Story, 'outcome'>) {
  const { t } = useImportWords();
  if (!records.linked && !records.alone) return null;
  return <Part step="ask" by={by} icon={<MessageCircleQuestion aria-hidden="true" />} title={t('story.ask')}>
    {questions.length ? <QuestionButtons questions={questions} /> : <Button asChild size="sm" variant="outline"><Link to="/chat">{t('path.askNow')}</Link></Button>}
  </Part>;
}

const LATER = ['image', 'scan', 'media'] as const;
/** Files that hold something Lumen has no way to read yet. They are named by what they are, with what is missing for them. */
export function ToRead({ report: { files }, outcome, onShow }: Story) {
  const { t, number } = useImportWords();
  const groups = LATER.flatMap((what) => { const n = outcome.notRead.reduce((sum, item) => item.what === what ? sum + item.n : sum, 0); return n ? [{ what, n }] : []; });
  const later = groups.reduce((sum, { n }) => sum + n, 0);
  // Together with those read they are all the files the sentence above counts.
  const other = files.skipped + files.failed - later;
  if (later <= 0 && other <= 0) return null;
  const way = 'rounded-sm text-left underline underline-offset-2 hover:text-foreground';
  return <div data-story="later" className="space-y-1 text-muted-foreground text-sm">
    {later > 0 && <p>{t(counted('story.later', later), { n: number(later), what: groups.map(({ what, n }) => t(counted(`story.${what}`, n), { n: number(n) })).join(', ') })}{' '}
      <button type="button" className={way} onClick={() => onShow({ state: 'skipped' })}>{t('auto.cutShow')}</button></p>}
    {other > 0 && <p>{t(counted('story.other', other), { n: number(other) })}</p>}
  </div>;
}
