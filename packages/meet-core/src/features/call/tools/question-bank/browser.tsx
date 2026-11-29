'use client';

import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { MAX_ARENA_TILES } from '@tuturuuu/realtime/meet/room-quiz-arena';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useRef, useState } from 'react';
import { sendQuizArenaAction } from '../../lib/quiz-arena-client';
import { BankEditor } from './editor';
import { BankField } from './fields';
import { bankListKey } from './save-button';
import type { BankAction, BankFilter, BankListRow } from './schema';

const fields = {
  search: 120,
  subject: 60,
  grade: 40,
  topic: 100,
  tag: 40,
} as const;

export function QuestionBankBrowser({
  meetingId,
  accountId,
  busy,
  onReuse,
}: {
  meetingId: string;
  accountId: string;
  busy: boolean;
  onReuse: (ids: string[]) => void;
}) {
  const t = useTranslations('meet.call.questionBank');
  const client = useQueryClient();
  const [filter, setFilter] = useState<BankFilter>({
    search: '',
    subject: '',
    grade: '',
    topic: '',
    tag: '',
  });
  const applied = useDeferredValue(filter);
  const [selected, setSelected] = useState<string[]>([]);
  const editTrigger = useRef<HTMLButtonElement>(null);
  const [edit, setEdit] = useState<BankListRow>();
  const [confirm, setConfirm] = useState<string>();
  const queryKey = [...bankListKey(meetingId), accountId, applied];
  const refresh = () =>
    client.invalidateQueries({ queryKey: bankListKey(meetingId) });
  const query = useInfiniteQuery({
    queryKey,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      sendQuizArenaAction(
        meetingId,
        {
          action: 'bank_list',
          filter: { ...applied, after: pageParam },
        },
        signal
      ),
    getNextPageParam: (page) => page.bankNext,
    retry: false,
    gcTime: 0,
    meta: { persist: false },
  });
  const remove = useMutation({
    mutationFn: (action: BankAction) => sendQuizArenaAction(meetingId, action),
    onSuccess: (_result, action) => {
      if (action.action === 'bank_delete')
        setSelected((ids) => ids.filter((id) => id !== action.id));
      setConfirm(undefined);
      return refresh();
    },
  });
  const rows = query.data?.pages.flatMap((page) => page.bankRows ?? []) ?? [];
  const disabled = busy || remove.isPending;
  const errorStatus = (query.error as { status?: number } | null)?.status;
  return (
    <section
      aria-label={t('title')}
      className="space-y-3 border-border border-t pt-3"
    >
      <div className="grid gap-2 sm:grid-cols-2">
        {(Object.keys(fields) as Array<keyof typeof fields>).map((field) => (
          <BankField
            key={field}
            label={t(field)}
            placeholder={t(`${field}Placeholder`)}
            value={filter[field]}
            maxLength={fields[field]}
            onChange={(event) => {
              setFilter({ ...filter, [field]: event.target.value });
              setConfirm(undefined);
              remove.reset();
            }}
          />
        ))}
      </div>
      {query.isPending ? (
        <Skeleton className="h-20" aria-label={t('loading')} />
      ) : query.isError ? (
        <div role="alert" className="space-y-2">
          <p className="text-sm">
            {t(errorStatus === 403 ? 'forbidden' : 'error')}
          </p>
          {errorStatus !== 403 && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void query.refetch()}
            >
              {t('retry')}
            </Button>
          )}
        </div>
      ) : rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t('empty')}</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((row) => (
            <li key={row.id} className="space-y-2 py-2">
              <label className="flex items-start gap-2 text-sm">
                <Checkbox
                  checked={selected.includes(row.id)}
                  disabled={
                    disabled ||
                    (!selected.includes(row.id) &&
                      selected.length === MAX_ARENA_TILES)
                  }
                  onCheckedChange={(checked) =>
                    setSelected((ids) =>
                      checked === true
                        ? [...ids, row.id]
                        : ids.filter((id) => id !== row.id)
                    )
                  }
                />
                <span className="wrap-break-word min-w-0">{row.prompt}</span>
              </label>
              <p className="wrap-break-word text-muted-foreground text-xs">
                {[row.subject, row.grade, row.topic, ...row.tags]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <div className="flex flex-wrap gap-2">
                {confirm === row.id ? (
                  <>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={disabled}
                      onClick={() =>
                        remove.mutate({
                          action: 'bank_delete',
                          id: row.id,
                          revision: row.revision,
                        })
                      }
                    >
                      {t('confirmDelete')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={disabled}
                      onClick={() => {
                        setConfirm(undefined);
                        remove.reset();
                      }}
                    >
                      {t('cancel')}
                    </Button>
                    {remove.isError && (
                      <span role="alert" className="text-destructive text-sm">
                        {t(
                          (remove.error as { status?: number } | null)
                            ?.status === 409
                            ? 'conflict'
                            : 'error'
                        )}
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={disabled}
                      onClick={(event) => {
                        editTrigger.current = event.currentTarget;
                        setEdit(row);
                      }}
                    >
                      {t('edit')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={disabled}
                      onClick={() => {
                        remove.reset();
                        setConfirm(row.id);
                      }}
                    >
                      {t('delete')}
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        {query.hasNextPage && (
          <Button
            size="sm"
            variant="outline"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {t('more')}
          </Button>
        )}
        <Button
          size="sm"
          disabled={disabled || query.isError || !selected.length}
          onClick={() => onReuse(selected)}
        >
          {t('useSelected', { count: selected.length })}
        </Button>
        {!!selected.length && (
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={() => setSelected([])}
          >
            {t('clearSelection')}
          </Button>
        )}
      </div>
      {edit && (
        <BankEditor
          meetingId={meetingId}
          accountId={accountId}
          row={edit}
          restoreFocus={() => editTrigger.current?.focus()}
          onClose={() => {
            setEdit(undefined);
            void refresh();
          }}
          onSaved={() => {
            setEdit(undefined);
            void refresh();
          }}
        />
      )}
    </section>
  );
}
