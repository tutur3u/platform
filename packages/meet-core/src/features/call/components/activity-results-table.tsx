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
        <div className="min-w-0 flex-1">
          <Input
            aria-label={t('search')}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('search')}
            startAdornment={<Search />}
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
                <TableCell className="text-center" colSpan={4}>
                  <span className="text-muted-foreground">{t('no_match')}</span>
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
                  <TableCell>
                    <Button
                      onClick={() => setSelected(row.alias)}
                      size="xs"
                      variant="link"
                    >
                      {row.name ?? t('guest')}
                    </Button>
                  </TableCell>
                  <TableCell className="max-sm:hidden">
                    <span className="tabular-nums">
                      {row.attempts}/{overview.activities}
                    </span>
                  </TableCell>
                  <TableCell className="text-right">
                    <span className="font-semibold tabular-nums">
                      {row.average === null ? '—' : `${row.average}%`}
                    </span>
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
