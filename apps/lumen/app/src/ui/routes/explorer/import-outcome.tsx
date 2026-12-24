import { Link } from '@tanstack/react-router';
import { Button } from '@tuturuuu/ui/button';
import type { ReactNode } from 'react';
import type { ImportOutcome } from '../../../mind/import-outcome';
import type { ImportReport } from '../../../mind/import-report';
import { RecordLink } from '../../components/record-link';
import { Card, useImportWords } from './import-parts';
import type { ImportSearch } from './search';

/** The records elsewhere that these files meet most. */
export function ConnectedWith({ outcome: { most } }: { outcome: ImportOutcome }) {
  const { t, number } = useImportWords();
  if (!most.length) return null;
  return (
    <Card title={t('turn.most')}>
      <ul>{most.map(({ record, links: n }) => <li key={record.id} className="flex min-w-0 items-center justify-between gap-3 text-sm"><RecordLink record={record} className="min-h-7" /><span className="shrink-0 text-muted-foreground tabular-nums">{number(n)}</span></li>)}</ul>
    </Card>
  );
}

const ASKED = ['connect', 'duplicate', 'verify'] as const;
/** What still needs a person, only about these files and their records. */
export function StillOpen({ source, outcome: { open }, files, onShow }: { source: string; outcome: ImportOutcome; files: ImportReport['files']; onShow: (part: Partial<ImportSearch>) => void }) {
  const { t, number, state } = useImportWords();
  const lines: { key: string; name: string; n: number; way: ReactNode }[] = [
    ...(['waiting', 'failed'] as const).map((key) => ({ key, name: state(key), n: files[key] ?? 0, way: <button type="button" aria-label={`${t('auto.cutShow')}: ${state(key)}`} onClick={() => onShow({ state: key })}>{t('auto.cutShow')}</button> })),
    ...ASKED.map((key) => ({ key, name: t(`improve.${key}`), n: open[key], way: <Link to="/graph" search={{ view: 'links', review: key, source }} aria-label={`${t('turn.review')}: ${t(`improve.${key}`)}`}>{t('turn.review')}</Link> })),
    { key: 'facts', name: t('improve.facts'), n: open.facts, way: <Link to="/explorer/activity" search={{ review: true }} aria-label={`${t('turn.all')}: ${t('improve.facts')}`}>{t('turn.all')}</Link> },
  ].filter(({ n }) => n > 0);
  return (
    <Card title={t('turn.open')} hint={lines.length ? t('turn.openHint') : undefined}>
      {lines.length === 0 ? <p className="text-muted-foreground text-sm">{t('turn.nothingOpen')}</p>
        : <ul className="divide-y text-sm">{lines.map(({ key, name, n, way }) => <li key={key} className="flex items-center gap-3 py-1.5 first:pt-0 last:pb-0">
          <span className="min-w-0 flex-1">{name}</span><span className="font-medium tabular-nums">{number(n)}</span>
          <Button asChild size="sm" variant="ghost" className="-mr-2 h-8 px-2">{way}</Button>
        </li>)}</ul>}
    </Card>
  );
}
