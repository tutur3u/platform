'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Users } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { useDebounce } from '@tuturuuu/ui/hooks/use-debounce';
import { Input } from '@tuturuuu/ui/input';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { CONTACTS_EDUCATION_EXTRAS } from '@/lib/education-extras';
import { AccountDialog } from './account-dialog';
import {
  ACCOUNT_GRID,
  AccountRow,
  type AccountRequest,
  PARENT_GRID,
} from './account-row';
import {
  ACCOUNT_STATES,
  type AccountFilters,
  type AccountList,
  listAccounts,
} from './accounts-api';
import { isPortalDisabledError } from './api';
import { listPortalClasses } from './class-api';
import { Choice } from './class-toolbar';
import { LoadingRows } from './loading-rows';
import { Pager } from './pager';

const NO_FILTERS: AccountFilters = { search: '', classId: '', state: '' };

/** Each student's parents, how far each one is, and the next step. */
export function Accounts({ wsId }: { wsId: string }) {
  const t = useTranslations('parent-portal');
  const [filters, setFilters] = useState(NO_FILTERS);
  const [offset, setOffset] = useState(0);
  const [asking, setAsking] = useState<AccountRequest | null>(null);
  const [search] = useDebounce(filters.search, 300);
  const asked = { ...filters, search: search.trim() };
  const list = useQuery({
    queryKey: ['parent-portal', wsId, 'accounts', asked, offset],
    queryFn: () => listAccounts(wsId, asked, offset),
    placeholderData: keepPreviousData,
    retry: (count, error) => !isPortalDisabledError(error) && count < 2,
  });
  const classes = useQuery({
    queryKey: ['parent-portal', wsId, 'class-names'],
    queryFn: () => listPortalClasses(wsId),
    // The class list belongs to publishing by class.
    enabled: CONTACTS_EDUCATION_EXTRAS,
  });
  const set = (change: Partial<AccountFilters>) => {
    setFilters({ ...filters, ...change });
    setOffset(0);
  };

  if (list.isError) {
    return (
      <div className="flex flex-wrap items-center gap-3" role="alert">
        <p className="text-destructive text-sm">
          {t(
            isPortalDisabledError(list.error)
              ? 'portal_disabled'
              : 'unavailable'
          )}
        </p>
        <Button
          disabled={list.isFetching}
          onClick={() => void list.refetch()}
          size="sm"
          variant="outline"
        >
          {t('records.retry')}
        </Button>
      </div>
    );
  }
  const label = t('by_class.search_students');
  const filtered = Boolean(filters.search || filters.classId || filters.state);
  return (
    <div className="space-y-4">
      <Summary
        counts={list.data?.counts}
        onChange={(state) => set({ state })}
        value={filters.state}
      />
      <div className="flex flex-wrap items-center gap-2" role="search">
        <Input
          aria-label={label}
          className="min-w-48 flex-1"
          maxLength={100}
          onChange={(event) => set({ search: event.target.value })}
          placeholder={label}
          type="search"
          value={filters.search}
        />
        {CONTACTS_EDUCATION_EXTRAS && (
          <Choice
            any={t('by_class.all_classes')}
            label={t('by_class.class')}
            onChange={(classId) => set({ classId })}
            options={(classes.data?.classes ?? []).map(({ id, name }) => [
              id,
              name,
            ])}
            value={filters.classId}
          />
        )}
        {filtered && (
          <Button onClick={() => set(NO_FILTERS)} size="sm" variant="ghost">
            {t('by_class.clear_filters')}
          </Button>
        )}
      </div>
      {!list.data ? (
        <LoadingRows />
      ) : list.data.students.length === 0 ? (
        <Empty
          announce
          icon={Users}
          title={t(filtered ? 'accounts.no_match' : 'accounts.empty')}
          {...(!filtered && { description: t('by_class.empty_hint') })}
        />
      ) : (
        <div
          aria-busy={list.isPlaceholderData}
          className={cn(
            'rounded-lg border',
            list.isPlaceholderData && 'opacity-60'
          )}
        >
          <div
            className={cn(
              ACCOUNT_GRID,
              'hidden text-muted-foreground text-xs md:grid'
            )}
          >
            <span>{t('by_class.student')}</span>
            <div className={PARENT_GRID}>
              <span>{t('by_class.link.label')}</span>
              <span>{t('by_class.status.label')}</span>
            </div>
          </div>
          <ul className="divide-y md:border-t">
            {list.data.students.map((student) => (
              <AccountRow
                key={student.contactId}
                onAsk={setAsking}
                student={student}
              />
            ))}
          </ul>
        </div>
      )}
      {list.data && (
        <Pager
          disabled={list.isPlaceholderData}
          onOffset={setOffset}
          page={list.data.page}
        />
      )}
      {asking && (
        <AccountDialog
          onClose={() => setAsking(null)}
          request={asking}
          wsId={wsId}
        />
      )}
    </div>
  );
}

/** How many students are at each stage; each number filters the list. */
function Summary({
  counts,
  onChange,
  value,
}: {
  counts: AccountList['counts'] | undefined;
  onChange: (state: AccountFilters['state']) => void;
  value: AccountFilters['state'];
}) {
  const t = useTranslations('parent-portal.accounts');
  return (
    <div
      aria-label={t('filter')}
      className="grid grid-cols-2 gap-2 sm:grid-cols-5"
      role="group"
    >
      {(['', ...ACCOUNT_STATES] as const).map((state) => (
        <button
          aria-pressed={value === state}
          className={cn(
            'rounded-lg border px-3 py-2 text-left outline-ring transition-colors hover:bg-accent focus-visible:outline-2',
            value === state && 'border-primary bg-primary/5',
            state === '' && 'col-span-2 sm:col-span-1'
          )}
          key={state}
          onClick={() => onChange(state)}
          type="button"
        >
          <span
            className={cn(
              'block font-semibold text-xl tabular-nums',
              state === 'attention' && counts?.attention && 'text-warning'
            )}
          >
            {counts?.[state || 'all'] ?? '–'}
          </span>
          <span className="block text-muted-foreground text-sm">
            {t(`state.${state || 'all'}`)}
          </span>
        </button>
      ))}
    </div>
  );
}
