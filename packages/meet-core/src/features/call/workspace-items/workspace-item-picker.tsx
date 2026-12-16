'use client';

import { Plus } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { type WorkspaceItemAdapter, workspaceItemAdapters } from './adapters';
import {
  type CreatableWorkspaceItemApp,
  isCreatableWorkspaceItemApp,
} from './creatable-apps';
import { useAvailableWorkspaceItemAdapters } from './use-workspace-items';
import { WorkspaceItemBrowser } from './workspace-item-browser';
import { WorkspaceItemCreateForm } from './workspace-item-create-form';

/**
 * The runner's picker for switching the shared item: one tab per app, a
 * search and the app's items from the meeting's workspace. Docs, Slides and
 * Sheets tabs also create a new item. Choosing or creating an item shares it
 * with the room and closes the picker. Render it inside a `Dialog` only for
 * people who run activities.
 */
export function WorkspaceItemPicker({
  meetingId,
  onShared,
  adapters: registered = workspaceItemAdapters,
}: {
  meetingId: string;
  onShared: () => void;
  adapters?: readonly WorkspaceItemAdapter[];
}) {
  const t = useTranslations('meet.call.workspace_items');
  const {
    available: adapters,
    unavailable,
    pending,
  } = useAvailableWorkspaceItemAdapters(meetingId, registered);
  const [creating, setCreating] = useState<CreatableWorkspaceItemApp | null>(
    null
  );

  return (
    <DialogContent closeLabel={t('close')} className="sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>{t('picker_title')}</DialogTitle>
        <DialogDescription className="sr-only">
          {t('picker_description')}
        </DialogDescription>
      </DialogHeader>
      {pending ? (
        <div role="status" aria-busy className="flex flex-col gap-3 py-2">
          <span className="sr-only">{t('loading')}</span>
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : (
        <WorkspaceItemBrowser
          meetingId={meetingId}
          adapters={adapters}
          unavailable={unavailable}
          initialApp={registered[0]?.app}
          onShared={onShared}
          toolbar={(adapter) =>
            isCreatableWorkspaceItemApp(adapter.app) && (
              <Button
                type="button"
                size="sm"
                variant={creating === adapter.app ? 'secondary' : 'outline'}
                aria-expanded={creating === adapter.app}
                onClick={() =>
                  setCreating((current) =>
                    current === adapter.app
                      ? null
                      : (adapter.app as CreatableWorkspaceItemApp)
                  )
                }
              >
                <Plus className="size-4" />
                {t(`create.new.${adapter.app}`)}
              </Button>
            )
          }
        >
          {(adapter) =>
            creating !== null &&
            creating === adapter.app && (
              <WorkspaceItemCreateForm
                key={creating}
                meetingId={meetingId}
                app={creating}
                onCreated={onShared}
                onCancel={() => setCreating(null)}
              />
            )
          }
        </WorkspaceItemBrowser>
      )}
    </DialogContent>
  );
}
