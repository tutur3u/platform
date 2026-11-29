'use client';

import { useMutation } from '@tanstack/react-query';
import { Loader2 } from '@tuturuuu/icons';
import { workspaceOffice } from '@tuturuuu/internal-api/office';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type FormEvent, useId, useState } from 'react';
import type { OfficeEditorKind } from '../lib/office-content';
import { useOfficeErrorMessage } from '../hooks/use-office-error-message';

const MAX_TITLE = 200;

export function OfficeNewItemForm({
  wsId,
  kind,
  itemHrefBase,
}: {
  readonly wsId: string;
  readonly kind: OfficeEditorKind;
  /** Item list path; the created item opens at `<itemHrefBase>/<id>`. */
  readonly itemHrefBase: string;
}) {
  const t = useTranslations('office-workspace.new');
  const errorMessage = useOfficeErrorMessage();
  const router = useRouter();
  const inputId = useId();
  const errorId = useId();
  const [title, setTitle] = useState('');

  const create = useMutation({
    mutationFn: (value: string) =>
      workspaceOffice(wsId).createItem({ kind, title: value }),
    onSuccess: ({ item }) => {
      router.push(`${itemHrefBase}/${encodeURIComponent(item.id)}`);
    },
  });

  const trimmed = title.trim();
  // Stays pending through navigation so the item is not created twice.
  const busy = create.isPending || create.isSuccess;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!trimmed || busy) return;
    create.mutate(trimmed);
  }

  return (
    <form onSubmit={submit} className="flex max-w-lg flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor={inputId}>{t('title_label')}</Label>
        <Input
          id={inputId}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder={t(`${kind}_placeholder`)}
          maxLength={MAX_TITLE}
          required
          autoFocus
          disabled={busy}
          aria-invalid={create.isError || undefined}
          aria-describedby={create.isError ? errorId : undefined}
        />
        {create.isError ? (
          <p id={errorId} role="alert" className="text-destructive text-sm">
            {errorMessage(create.error)}
          </p>
        ) : null}
      </div>
      <Button type="submit" disabled={!trimmed || busy} className="self-start">
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
        {t('create')}
      </Button>
    </form>
  );
}
