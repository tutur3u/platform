'use client';

import { Hourglass, Search } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@tuturuuu/ui/table';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  type MeetManagerResults,
  needsMarking,
  summarizeMeetResults,
} from '../lib/activity-results';
import { ActivityResultsDetail } from './activity-results-detail';
import { ResultsSection } from './activity-results-overview';

export function ActivityResultsTable({
  data,
  meetingId,
}: {
  data: MeetManagerResults;
  meetingId: string;
}) {
  const t = useTranslations('meet.activity_results');
  const [search, setSearch] = useState('');
  const [onlyToMark, setOnlyToMark] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const overview = summarizeMeetResults(data);
  const toMarkByAlias = new Map<string, number>();
  for (const row of data.results)
    if (needsMarking(row))
      toMarkByAlias.set(
        row.participant_alias,
        (toMarkByAlias.get(row.participant_alias) ?? 0) + 1
      );
  const query = search.trim().toLocaleLowerCase();
  const rows = overview.learners.filter(
    (row) =>
      (!query || (row.name ?? '').toLocaleLowerCase().includes(query)) &&
      (!onlyToMark || toMarkByAlias.has(row.alias))
  );
  const selectedLearner = overview.learners.find(
    (row) => row.alias === selected
  );

  return (
    <ResultsSection
      title={t('participants_count', { count: overview.participants })}
    >
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label={t('search')}
            className="pl-9"
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('search')}
            value={search}
          />
        </div>
        <Button
          aria-pressed={onlyToMark}
          onClick={() => setOnlyToMark(!onlyToMark)}
          size="sm"
          variant={onlyToMark ? 'default' : 'secondary'}
        >
          <Hourglass className="size-4" />
          {t('needs_marking_filter', { count: overview.needsMarking })}
        </Button>
      </div>
      <div className="-mx-4 overflow-x-auto px-4">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('participant')}</TableHead>
              <TableHead className="max-sm:hidden">{t('done')}</TableHead>
              <TableHead className="text-right">{t('grade')}</TableHead>
              <TableHead className="text-right">{t('status')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell
                  className="text-center text-muted-foreground"
                  colSpan={4}
                >
                  {t('no_match')}
                </TableCell>
              </TableRow>
            )}
            {rows.map((row) => {
              const toMark = toMarkByAlias.get(row.alias) ?? 0;
              return (
                <TableRow
                  data-state={row.alias === selected ? 'selected' : undefined}
                  key={row.alias}
                >
                  <TableCell className="font-medium">
                    <Button
                      className="h-auto p-0 font-medium"
                      onClick={() => setSelected(row.alias)}
                      variant="link"
                    >
                      {row.name ?? t('guest')}
                    </Button>
                  </TableCell>
                  <TableCell className="tabular-nums max-sm:hidden">
                    {row.attempts}/{overview.activities}
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">
                    {row.average === null ? '—' : `${row.average}%`}
                  </TableCell>
                  <TableCell className="text-right">
                    {toMark ? (
                      <Badge size="sm" variant="warning">
                        {t('to_mark', { count: toMark })}
                      </Badge>
                    ) : (
                      <Badge size="sm" variant="success">
                        {t('status_marked')}
                      </Badge>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <ActivityResultsDetail
        data={data}
        learner={selectedLearner ?? null}
        meetingId={meetingId}
        onClose={() => setSelected(null)}
      />
    </ResultsSection>
  );
}
