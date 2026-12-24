import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import { ApiError } from '../../api';
import { useDates } from '../../components/date-text';
import { importRunsQuery } from '../../import-page-api';
import { Card, useImportWords } from './import-parts';

const COUNTS = ['added', 'updated', 'moved', 'cut', 'skipped', 'failed', 'missing'] as const;
const SHOWN = 5;

/** Every look that found something new, with what it counted. */
export function EachLook({ id }: { id: string }) {
  const { t, number, errorMessage } = useImportWords();
  const dates = useDates();
  const [all, setAll] = useState(false);
  const data = useQuery(importRunsQuery(id)).data;
  if (!data?.runs.length) return null;
  const { runs, more } = data;
  const shown = all ? runs : runs.slice(0, SHOWN);
  return (
    <Card title={t('runs.title')} hint={t('runs.hint')}>
      <ul className="divide-y text-sm">
        {shown.map((run) => <li key={run.id} className="py-2 first:pt-0 last:pb-0">
          <p>{COUNTS.filter((key) => run[key]).map((key) => t(`runs.${key}`, { n: number(run[key]) })).join(', ')}</p>
          {run.error && <p>{errorMessage(new ApiError(run.error))}</p>}
          <p className="text-muted-foreground text-xs">{dates.full(run.at, 'minutes')}</p>
        </li>)}
      </ul>
      {shown.length < runs.length ? <Button size="sm" variant="ghost" className="mt-2 -ml-2" onClick={() => setAll(true)}>{t('runs.more', { n: number(runs.length - shown.length) })}</Button>
        : more && <p className="mt-3 text-muted-foreground text-xs">{t('runs.older')}</p>}
    </Card>
  );
}
