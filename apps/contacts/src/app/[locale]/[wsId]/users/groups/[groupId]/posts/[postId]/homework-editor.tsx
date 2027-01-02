'use client';

import { useMutation } from '@tanstack/react-query';
import { Plus } from '@tuturuuu/icons';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import {
  type UserGroupPostHomeworkItem,
  updateUserGroupPost,
} from '@tuturuuu/internal-api/posts';
import { Button } from '@tuturuuu/ui/button';
import { DateTimePicker } from '@tuturuuu/ui/date-time-picker';
import { toast } from '@tuturuuu/ui/sonner';
import {
  HOMEWORK_NOTE_LIMIT,
  type HomeworkDetails,
} from '@tuturuuu/users-core/lib/post-format';
import { HOMEWORK_ITEM_LIMIT } from '@tuturuuu/users-core/lib/post-homework';
import { HandInSummary } from '@tuturuuu/users-ui/components/hand-in-summary';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { type PostText, PostTextEditor, PostTextView } from '../../post-text';
import type { HandedIn } from './data';
import { formatMoment } from './hand-in-status';
import { HomeworkRow, type Row } from './homework-row';

interface Props {
  canUpdate: boolean;
  details: HomeworkDetails;
  groupId: string;
  handedIn?: HandedIn;
  items: UserGroupPostHomeworkItem[];
  postId: string;
  wsId: string;
}

type Draft = { deadline: Date | undefined; note: PostText; rows: Row[] };

const NO_TEXT: PostText = { text: '', content: null };
const blank = (): Row => ({
  id: crypto.randomUUID(),
  title: '',
  description: NO_TEXT,
  handIn: {},
  max: '',
});
const asks = (row: Row) =>
  Object.values(row.handIn).some((part) => part !== undefined);

/** A day picked without a time starts at 00:00, but is a deadline until it ends. */
const endOfDay = (date: Date | undefined, timeZone: string) => {
  if (!date) return date;
  const time = new Intl.DateTimeFormat('en-GB', {
    timeStyle: 'short',
    timeZone,
  }).format(date);
  return time === '00:00'
    ? new Date(date.getTime() + (24 * 60 - 1) * 60_000)
    : date;
};

/** The homework of one class post, which every student of the class gets. */
export function HomeworkEditor({
  canUpdate,
  details,
  groupId,
  handedIn,
  items,
  postId,
  wsId,
}: Props) {
  const t = useTranslations('ws_post_details.homework');
  const common = useTranslations('common');
  const locale = useLocale();
  const timeZone = handedIn?.timeZone ?? 'Asia/Ho_Chi_Minh';
  const handedInCount = Object.keys(handedIn?.times ?? {}).length;
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [blocked, setBlocked] = useState<Record<string, boolean>>({});
  const block = (key: string) => (value: boolean) =>
    setBlocked((all) => ({ ...all, [key]: value }));
  const waiting = Object.values(blocked).includes(true);
  const save = useMutation({
    mutationFn: ({ deadline, note, rows }: Draft) =>
      updateUserGroupPost(wsId, groupId, postId, {
        homework_content: rows.map((row) => ({
          id: row.id,
          title: row.title.trim(),
          description: row.description.text.trim() || null,
          max_score: row.max === '' ? null : Number(row.max),
        })),
        homework_details: {
          note: note.text.trim() ? note : null,
          items: Object.fromEntries(
            rows.flatMap(({ description, id }) =>
              description.content ? [[id, description.content]] : []
            )
          ),
          ...(rows.some(asks) && {
            hand_in: Object.fromEntries(
              rows.filter(asks).map((row) => [row.id, row.handIn])
            ),
          }),
          ...(deadline && { deadline: deadline.toISOString() }),
        },
      }),
    onSuccess: () => {
      setDraft(null);
      toast.success(t('saved'));
      router.refresh();
    },
    onError: (error) => {
      toast.error(
        t(
          error instanceof InternalApiError &&
            error.code === 'homework_handed_in'
            ? 'handed_in_keep_item'
            : 'save_failed'
        )
      );
    },
  });

  const textOf = (item: UserGroupPostHomeworkItem): PostText => ({
    text: item.description ?? '',
    content: details.items[item.id] ?? null,
  });
  const setRows = (next: (rows: Row[]) => Row[]) =>
    setDraft((all) => all && { ...all, rows: next(all.rows) });
  const change = (id: string, next: Partial<Row>) =>
    setRows((rows) =>
      rows.map((row) => (row.id === id ? { ...row, ...next } : row))
    );
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (draft && !save.isPending && !waiting) save.mutate(draft);
  };

  if (!draft) {
    return (
      <section aria-labelledby="homework-title" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-lg" id="homework-title">
            {t('title')}
          </h2>
          {canUpdate && (
            <Button
              onClick={() =>
                setDraft({
                  deadline: details.deadline
                    ? new Date(details.deadline)
                    : undefined,
                  note: details.note ?? NO_TEXT,
                  rows:
                    items.length === 0
                      ? [blank()]
                      : items.map((item) => ({
                          id: item.id,
                          title: item.title,
                          description: textOf(item),
                          handIn: details.hand_in?.[item.id] ?? {},
                          max:
                            item.max_score === null ? '' : `${item.max_score}`,
                        })),
                })
              }
              size="sm"
              variant="outline"
            >
              {t(items.length === 0 ? 'add' : 'edit')}
            </Button>
          )}
        </div>
        {details.deadline && (
          <p className="text-sm">
            {t('deadline_at', {
              time: formatMoment(details.deadline, locale, timeZone),
            })}
          </p>
        )}
        {details.note && (
          <div className="space-y-1">
            <h3 className="font-medium text-sm">{t('note')}</h3>
            <PostTextView {...details.note} wsId={wsId} />
          </div>
        )}
        {items.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t('empty')}</p>
        ) : (
          <ol className="divide-y border-y text-sm">
            {items.map((item) => (
              <li className="flex gap-4 py-2" key={item.id}>
                <div className="min-w-0 flex-1">
                  <p className="wrap-anywhere font-medium">{item.title}</p>
                  {item.description && (
                    <PostTextView {...textOf(item)} wsId={wsId} />
                  )}
                  <HandInSummary handIn={details.hand_in?.[item.id]} />
                </div>
                <p className="shrink-0 text-muted-foreground tabular-nums">
                  {item.max_score === null
                    ? t('not_marked')
                    : t('marked_out_of', { max: item.max_score })}
                </p>
              </li>
            ))}
          </ol>
        )}
      </section>
    );
  }

  return (
    <form
      aria-labelledby="homework-title"
      className="space-y-3"
      onSubmit={submit}
    >
      <h2 className="font-semibold text-lg" id="homework-title">
        {t('title')}
      </h2>
      {handedInCount > 0 && (
        <p className="text-dynamic-orange text-sm">
          {t('handed_in_warning', { count: handedInCount })}
        </p>
      )}
      <fieldset className="grid gap-1.5" disabled={save.isPending}>
        <legend className="mb-1.5 font-medium text-sm">{t('deadline')}</legend>
        <div className="sm:max-w-xs">
          <DateTimePicker
            date={draft.deadline}
            disabled={save.isPending}
            preferences={{
              timeFormat: '24h',
              timezone: timeZone,
              weekStartsOn: 1,
            }}
            setDate={(next) =>
              setDraft(
                (all) =>
                  all && {
                    ...all,
                    deadline: all.deadline ? next : endOfDay(next, timeZone),
                  }
              )
            }
          />
        </div>
      </fieldset>
      <PostTextEditor
        compact
        disabled={save.isPending}
        label={t('note')}
        limit={HOMEWORK_NOTE_LIMIT}
        onBlocked={block('note')}
        onChange={(note) => setDraft((all) => all && { ...all, note })}
        value={draft.note}
        wsId={wsId}
      />
      <fieldset className="divide-y border-y" disabled={save.isPending}>
        {draft.rows.map((row, index) => (
          <HomeworkRow
            disabled={save.isPending}
            key={row.id}
            kept={handedIn?.items.includes(row.id) ?? false}
            number={index + 1}
            onBlocked={block(row.id)}
            onChange={(next) => change(row.id, next)}
            onRemove={() => {
              setRows((rows) => rows.filter((other) => other.id !== row.id));
              block(row.id)(false);
            }}
            row={row}
            wsId={wsId}
          />
        ))}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={save.isPending || draft.rows.length >= HOMEWORK_ITEM_LIMIT}
          onClick={() => setRows((rows) => [...rows, blank()])}
          size="sm"
          type="button"
          variant="outline"
        >
          <Plus className="h-4 w-4" />
          {t('add_item')}
        </Button>
        <Button disabled={save.isPending || waiting} size="sm" type="submit">
          {save.isPending ? common('saving') : common('save')}
        </Button>
        <Button
          disabled={save.isPending}
          onClick={() => setDraft(null)}
          size="sm"
          type="button"
          variant="ghost"
        >
          {common('cancel')}
        </Button>
      </div>
    </form>
  );
}
