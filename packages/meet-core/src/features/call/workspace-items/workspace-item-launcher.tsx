'use client';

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
 * What a runner sees on the stage before anything is shared: one card per
 * app to create a new Doc, Slide deck or Sheet, and the workspace's existing
 * items to open in one click. Creating or opening an item shares it with the
 * room, and the stage switches to it.
 */
export function WorkspaceItemLauncher({
  meetingId,
  adapters: registered = workspaceItemAdapters,
}: {
  meetingId: string;
  adapters?: readonly WorkspaceItemAdapter[];
}) {
  const t = useTranslations('meet.call.workspace_items');
  const id = useId();
  const { available: adapters, unavailable } =
    useAvailableWorkspaceItemAdapters(meetingId, registered);
  const creatable = creatableWorkspaceItemApps(adapters);
  const [creating, setCreating] = useState<CreatableWorkspaceItemApp | null>(
    null
  );
  const current = creatable.some((entry) => entry.app === creating)
    ? creating
    : null;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 py-2">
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
              onCreated={() => setCreating(null)}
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
        />
      </section>
    </div>
  );
}
