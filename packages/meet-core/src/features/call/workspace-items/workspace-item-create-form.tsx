'use client';

import { Loader2 } from '@tuturuuu/icons';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { WORKSPACE_ITEM_TITLE_MAX_LENGTH } from '../lib/workspace-item';
import {
  type CreatableWorkspaceItemApp,
  creatableWorkspaceItemMeta,
} from './creatable-apps';
import {
  useCreateWorkspaceItem,
  workspaceItemFailure,
} from './use-workspace-items';

type Visibility = 'workspace' | 'restricted';

/**
 * Names a new Doc, Slide deck or Sheet and creates it in the meeting's
 * workspace, which also shares it with the room. Slides and Sheets ask who
 * may open it; Docs follow the workspace's document permission. An empty
 * title uses the app's untitled name.
 */
export function WorkspaceItemCreateForm({
  meetingId,
  app,
  onCreated,
  onCancel,
  className,
}: {
  meetingId: string;
  app: CreatableWorkspaceItemApp;
  onCreated: () => void;
  onCancel: () => void;
  className?: string;
}) {
  const t = useTranslations('meet.call.workspace_items.create');
  const tItems = useTranslations('meet.call.workspace_items');
  const id = useId();
  const meta = creatableWorkspaceItemMeta(app);
  const create = useCreateWorkspaceItem(meetingId);
  const [title, setTitle] = useState('');
  const [visibility, setVisibility] = useState<Visibility>('workspace');

  function submit() {
    if (create.isPending) return;
    const name = title.trim() || t(`untitled.${app}`);
    create.mutate(
      {
        app,
        title: name.slice(0, WORKSPACE_ITEM_TITLE_MAX_LENGTH),
        ...(meta.choosesVisibility ? { visibility } : {}),
      },
      { onSuccess: onCreated }
    );
  }

  return (
    <form
      aria-label={t(`new.${app}`)}
      className={cn(
        'flex flex-col gap-3 rounded-lg border bg-card p-3',
        className
      )}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-title`}>{t('title_label')}</Label>
        <Input
          id={`${id}-title`}
          autoFocus
          maxLength={WORKSPACE_ITEM_TITLE_MAX_LENGTH}
          placeholder={t(`untitled.${app}`)}
          value={title}
          disabled={create.isPending}
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>
      {meta.choosesVisibility && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label id={`${id}-visibility`}>{t('visibility_label')}</Label>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            aria-labelledby={`${id}-visibility`}
            value={visibility}
            disabled={create.isPending}
            onValueChange={(next) =>
              (next === 'workspace' || next === 'restricted') &&
              setVisibility(next)
            }
          >
            <ToggleGroupItem value="workspace">
              {t('visibility.workspace')}
            </ToggleGroupItem>
            <ToggleGroupItem value="restricted">
              {t('visibility.restricted')}
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      )}
      {create.isError && (
        <Alert variant="destructive">
          <AlertDescription>
            {tItems(`errors.${workspaceItemFailure(create.error)}`)}
          </AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={create.isPending}
          onClick={onCancel}
        >
          {t('cancel')}
        </Button>
        <Button type="submit" size="sm" disabled={create.isPending}>
          {create.isPending && <Loader2 className="size-4 animate-spin" />}
          {create.isPending ? t('creating') : t('submit')}
        </Button>
      </div>
    </form>
  );
}
