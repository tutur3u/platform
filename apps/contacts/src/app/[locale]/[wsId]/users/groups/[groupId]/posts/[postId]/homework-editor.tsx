'use client';

import { useMutation } from '@tanstack/react-query';
import { Plus, Trash2 } from '@tuturuuu/icons';
import {
  type UserGroupPostHomeworkItem,
  updateUserGroupPost,
} from '@tuturuuu/internal-api/posts';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import {
  HOMEWORK_NOTE_LIMIT,
  type HomeworkDetails,
} from '@tuturuuu/users-core/lib/post-format';
import {
  HOMEWORK_DESCRIPTION_LIMIT,
  HOMEWORK_ITEM_LIMIT,
  HOMEWORK_SCORE_LIMIT,
  HOMEWORK_TITLE_LIMIT,
} from '@tuturuuu/users-core/lib/post-homework';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { type PostText, PostTextEditor, PostTextView } from '../../post-text';

interface Props {
  canUpdate: boolean;
  details: HomeworkDetails;
  groupId: string;
  items: UserGroupPostHomeworkItem[];
  postId: string;
  wsId: string;
}

type Row = { id: string; title: string; description: PostText; max: string };
type Draft = { note: PostText; rows: Row[] };

const NO_TEXT: PostText = { text: '', content: null };
const blank = (): Row => ({
  id: crypto.randomUUID(),
  title: '',
  description: NO_TEXT,
  max: '',
});

/** The homework of one class post, which every student of the class gets. */
export function HomeworkEditor({
  canUpdate,
  details,
  groupId,
  items,
  postId,
  wsId,
}: Props) {
  const t = useTranslations('ws_post_details.homework');
  const common = useTranslations('common');
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [blocked, setBlocked] = useState<Record<string, boolean>>({});
  const block = (key: string) => (value: boolean) =>
    setBlocked((all) => ({ ...all, [key]: value }));
  const waiting = Object.values(blocked).includes(true);
  const save = useMutation({
    mutationFn: ({ note, rows }: Draft) =>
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
        },
      }),
    onSuccess: () => {
      setDraft(null);
      toast.success(t('saved'));
      router.refresh();
    },
    onError: () => {
      toast.error(t('save_failed'));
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
                  note: details.note ?? NO_TEXT,
                  rows:
                    items.length === 0
                      ? [blank()]
                      : items.map((item) => ({
                          id: item.id,
                          title: item.title,
                          description: textOf(item),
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
          <div
            className="grid gap-3 py-3 sm:grid-cols-[minmax(0,1fr)_10rem_auto] sm:items-end"
            key={row.id}
          >
            <div className="grid gap-1.5">
              <Label htmlFor={`homework-title-${row.id}`}>
                {t('item', { number: index + 1 })}
              </Label>
              <Input
                id={`homework-title-${row.id}`}
                maxLength={HOMEWORK_TITLE_LIMIT}
                onChange={(event) =>
                  change(row.id, { title: event.target.value })
                }
                pattern=".*\S.*"
                placeholder={t('item_placeholder')}
                required
                value={row.title}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`homework-max-${row.id}`}>{t('max_score')}</Label>
              <Input
                id={`homework-max-${row.id}`}
                max={HOMEWORK_SCORE_LIMIT}
                min={0.25}
                onChange={(event) =>
                  change(row.id, { max: event.target.value })
                }
                placeholder={t('not_marked')}
                step="any"
                type="number"
                value={row.max}
              />
            </div>
            <Button
              aria-label={t('remove', { number: index + 1 })}
              onClick={() =>
                setRows((rows) => rows.filter((other) => other.id !== row.id))
              }
              size="icon"
              type="button"
              variant="ghost"
            >
              <Trash2 className="h-4 w-4" />
            </Button>
            <div className="sm:col-span-3">
              <PostTextEditor
                compact
                disabled={save.isPending}
                label={t('description', { number: index + 1 })}
                limit={HOMEWORK_DESCRIPTION_LIMIT}
                onBlocked={block(row.id)}
                onChange={(description) => change(row.id, { description })}
                value={row.description}
                wsId={wsId}
              />
            </div>
          </div>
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
