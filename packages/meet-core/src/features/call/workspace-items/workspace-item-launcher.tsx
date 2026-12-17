'use client';

import { Skeleton } from '@tuturuuu/ui/skeleton';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { type WorkspaceItemAdapter, workspaceItemAdapters } from './adapters';
import {
  type CreatableWorkspaceItemApp,
  creatableWorkspaceItemApps,
} from './creatable-apps';
import { useAvailableWorkspaceItemAdapters } from './use-workspace-items';
import { WorkspaceItemBrowser } from './workspace-item-browser';
import { WorkspaceItemCreateForm } from './workspace-item-create-form';

/**
 * What a runner sees on the stage before anything is shared, and again when
 * they switch to another item: one card per app to create a new Doc, Slide deck
 * or Sheet, and the workspace's existing items to open in one click. Creating
 * or opening an item shares it with the room, and the stage switches to it.
 */
export function WorkspaceItemLauncher({
  meetingId,
  adapters: registered = workspaceItemAdapters,
  onShared,
}: {
  meetingId: string;
  adapters?: readonly WorkspaceItemAdapter[];
  /** Runs once a created or chosen item is shared with the room. */
  onShared?: () => void;
}) {
  const t = useTranslations('meet.call.workspace_items');
  const id = useId();
  const {
    available: adapters,
    unavailable,
    pending,
  } = useAvailableWorkspaceItemAdapters(meetingId, registered);
  const creatable = creatableWorkspaceItemApps(adapters);
  const [creating, setCreating] = useState<CreatableWorkspaceItemApp | null>(
    null
  );
  const current = creatable.some((entry) => entry.app === creating)
    ? creating
    : null;

  if (pending) {
    return (
      <div
        role="status"
        aria-busy
        data-activity-flush=""
        className="mx-auto flex w-full max-w-2xl shrink-0 flex-col gap-6 p-4"
      >
        <span className="sr-only">{t('loading')}</span>
        <div className="grid grid-cols-1 gap-2 @md:grid-cols-3">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
        <div className="flex flex-col gap-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      </div>
    );
  }

  // One scroll area, the pane's own body, holds everything here at its natural
  // height. On a short pane nothing is squeezed away, and the padding scrolls
  // with the content, so the last item always clears the edge.
  return (
    <div
      data-activity-flush=""
      className="mx-auto flex w-full max-w-2xl shrink-0 flex-col gap-6 p-4"
    >
      {creatable.length > 0 && (
        <section
          aria-labelledby={`${id}-create`}
          className="flex flex-col gap-3"
        >
          <h3 id={`${id}-create`} className="font-semibold text-sm">
            {t('launcher.create_title')}
          </h3>
          <div className="grid grid-cols-1 gap-2 @md:grid-cols-3">
            {creatable.map((entry) => {
              const selected = current === entry.app;
              return (
                <button
                  key={entry.app}
                  type="button"
                  aria-expanded={selected}
                  onClick={() => setCreating(selected ? null : entry.app)}
                  className={cn(
                    'flex items-center gap-3 rounded-xl border bg-card p-3 text-left shadow-elevation-1 transition-colors',
                    'hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    selected && 'border-primary bg-accent'
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'grid size-9 shrink-0 place-items-center rounded-lg',
                      entry.tile
                    )}
                  >
                    <entry.icon className="size-5" />
                  </span>
                  <span className="min-w-0 truncate font-medium text-sm">
                    {t(`create.new.${entry.app}`)}
                  </span>
                </button>
              );
            })}
          </div>
          {current && (
            <WorkspaceItemCreateForm
              key={current}
              meetingId={meetingId}
              app={current}
              onCreated={() => {
                setCreating(null);
                onShared?.();
              }}
              onCancel={() => setCreating(null)}
            />
          )}
        </section>
      )}
      <section aria-labelledby={`${id}-open`} className="flex flex-col gap-3">
        <h3 id={`${id}-open`} className="font-semibold text-sm">
          {t('launcher.open_title')}
        </h3>
        <WorkspaceItemBrowser
          meetingId={meetingId}
          adapters={adapters}
          unavailable={unavailable}
          initialApp={registered[0]?.app}
          onShared={onShared}
        />
      </section>
    </div>
  );
}
