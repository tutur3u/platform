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
import { Textarea } from '@tuturuuu/ui/textarea';
import {
  HOMEWORK_DESCRIPTION_LIMIT,
  HOMEWORK_ITEM_LIMIT,
  HOMEWORK_SCORE_LIMIT,
  HOMEWORK_TITLE_LIMIT,
} from '@tuturuuu/users-core/lib/post-homework';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';

interface Props {
  canUpdate: boolean;
  groupId: string;
  items: UserGroupPostHomeworkItem[];
  postId: string;
  wsId: string;
}

type Draft = { id: string; title: string; description: string; max: string };

const blank = (): Draft => ({
  id: crypto.randomUUID(),
  title: '',
  description: '',
  max: '',
});

/** The homework of one class post, which every student of the class gets. */
export function HomeworkEditor({
  canUpdate,
  groupId,
  items,
  postId,
  wsId,
}: Props) {
  const t = useTranslations('ws_post_details.homework');
  const common = useTranslations('common');
  const router = useRouter();
  const [draft, setDraft] = useState<Draft[] | null>(null);
  const save = useMutation({
    mutationFn: (rows: Draft[]) =>
      updateUserGroupPost(wsId, groupId, postId, {
        homework_content: rows.map((row) => ({
          id: row.id,
          title: row.title.trim(),
          description: row.description.trim() || null,
          max_score: row.max === '' ? null : Number(row.max),
        })),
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

  const change = (id: string, next: Partial<Draft>) =>
    setDraft(
      (rows) =>
        rows?.map((row) => (row.id === id ? { ...row, ...next } : row)) ?? null
    );
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (draft && !save.isPending) save.mutate(draft);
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
                setDraft(
                  items.length === 0
                    ? [blank()]
                    : items.map((item) => ({
                        id: item.id,
                        title: item.title,
                        description: item.description ?? '',
                        max: item.max_score === null ? '' : `${item.max_score}`,
                      }))
                )
              }
              size="sm"
              variant="outline"
            >
              {t(items.length === 0 ? 'add' : 'edit')}
            </Button>
          )}
        </div>
        {items.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t('empty')}</p>
        ) : (
          <ol className="divide-y border-y text-sm">
            {items.map((item) => (
              <li className="flex gap-4 py-2" key={item.id}>
                <div className="min-w-0 flex-1">
                  <p className="wrap-anywhere font-medium">{item.title}</p>
                  {item.description && (
                    <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">
                      {item.description}
                    </p>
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
      <fieldset className="divide-y border-y" disabled={save.isPending}>
        {draft.map((row, index) => (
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
                setDraft(draft.filter((other) => other.id !== row.id))
              }
              size="icon"
              type="button"
              variant="ghost"
            >
              <Trash2 className="h-4 w-4" />
            </Button>
            <Textarea
              aria-label={t('description', { number: index + 1 })}
              className="min-h-16 sm:col-span-2"
              maxLength={HOMEWORK_DESCRIPTION_LIMIT}
              onChange={(event) =>
                change(row.id, { description: event.target.value })
              }
              placeholder={t('description_placeholder')}
              value={row.description}
            />
          </div>
        ))}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={save.isPending || draft.length >= HOMEWORK_ITEM_LIMIT}
          onClick={() => setDraft([...draft, blank()])}
          size="sm"
          type="button"
          variant="outline"
        >
          <Plus className="h-4 w-4" />
          {t('add_item')}
        </Button>
        <Button disabled={save.isPending} size="sm" type="submit">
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
