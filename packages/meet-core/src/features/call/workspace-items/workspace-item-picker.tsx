'use client';

import { Search } from '@tuturuuu/icons';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import {
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { useDebounce } from '@tuturuuu/ui/hooks/use-debounce';
import { Empty } from '@tuturuuu/ui/empty';
import { Input } from '@tuturuuu/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { type WorkspaceItemAdapter, workspaceItemAdapters } from './adapters';
import {
  useAvailableWorkspaceItemAdapters,
  useShareWorkspaceItem,
  workspaceItemFailure,
} from './use-workspace-items';
import { WorkspaceItemList } from './workspace-item-list';

/**
 * The host's picker: one tab per app, a search, and the app's items from the
 * meeting's workspace. Choosing an item shares it with the room and closes
 * the picker. Render it inside a `Dialog` only for people who run activities.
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
  const adapters = useAvailableWorkspaceItemAdapters(meetingId, registered);
  const [app, setApp] = useState(registered[0]?.app ?? '');
  const [search, setSearch] = useState('');
  const [q] = useDebounce(search, 250);
  const adapter = adapters.find((entry) => entry.app === app) ?? adapters[0];
  const share = useShareWorkspaceItem(meetingId);

  return (
    <DialogContent closeLabel={t('close')} className="sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>{t('picker_title')}</DialogTitle>
        <DialogDescription className="sr-only">
          {t('picker_description')}
        </DialogDescription>
      </DialogHeader>
      {adapter && (
        <Tabs
          value={adapter?.app}
          onValueChange={(next) => {
            setApp(next);
            setSearch('');
            share.reset();
          }}
        >
          <TabsList>
            {adapters.map((entry) => (
              <TabsTrigger key={entry.app} value={entry.app}>
                <entry.icon className="size-4" />
                {t(`apps.${entry.labelKey}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      )}
      {!adapter && <Empty compact announce title={t('errors.unavailable')} />}
      {adapter && (
        <>
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              aria-label={t('search_label')}
              className="pl-9"
              placeholder={t(`search_placeholder.${adapter.labelKey}`)}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          {share.isError && (
            <Alert variant="destructive">
              <AlertDescription>
                {t(`errors.${workspaceItemFailure(share.error)}`)}
              </AlertDescription>
            </Alert>
          )}
          <div className="max-h-80 min-h-32 overflow-y-auto">
            <WorkspaceItemList
              key={adapter.app}
              adapter={adapter}
              meetingId={meetingId}
              q={q}
              busy={share.isPending}
              onPick={(choice, wsId, title) =>
                share.mutate(
                  { adapter, choice, wsId, title },
                  { onSuccess: onShared }
                )
              }
            />
          </div>
        </>
      )}
    </DialogContent>
  );
}
