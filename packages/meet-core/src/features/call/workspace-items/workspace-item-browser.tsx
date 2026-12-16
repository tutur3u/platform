'use client';

import { Search } from '@tuturuuu/icons';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Empty } from '@tuturuuu/ui/empty';
import { useDebounce } from '@tuturuuu/ui/hooks/use-debounce';
import { Input } from '@tuturuuu/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { cn } from '@tuturuuu/utils/format';
import { useFormatter, useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import type { WorkspaceItemAdapter } from './adapters';
import {
  useShareWorkspaceItem,
  workspaceItemFailure,
} from './use-workspace-items';
import { WorkspaceItemList } from './workspace-item-list';

/**
 * One tab per app, a search and the app's items from the meeting's
 * workspace. Choosing an item shares it with the room. `toolbar` renders
 * beside the search for the selected app, and `children` below it. Apps in
 * `unavailable` have no tab; one line under the tabs names them.
 */
export function WorkspaceItemBrowser({
  meetingId,
  adapters,
  unavailable = [],
  initialApp,
  fillHeight = false,
  onShared,
  toolbar,
  children,
}: {
  meetingId: string;
  /** The apps the meeting's workspace offers, in tab order. */
  adapters: readonly WorkspaceItemAdapter[];
  /** Registered apps switched off for the meeting's workspace. */
  unavailable?: readonly WorkspaceItemAdapter[];
  initialApp?: string;
  /** Fill the parent flex column height instead of capping the list at `max-h-80`. */
  fillHeight?: boolean;
  onShared?: () => void;
  toolbar?: (adapter: WorkspaceItemAdapter) => ReactNode;
  children?: (adapter: WorkspaceItemAdapter) => ReactNode;
}) {
  const t = useTranslations('meet.call.workspace_items');
  const format = useFormatter();
  const [app, setApp] = useState(initialApp ?? adapters[0]?.app ?? '');
  const [search, setSearch] = useState('');
  const [q] = useDebounce(search, 250);
  const adapter = adapters.find((entry) => entry.app === app) ?? adapters[0];
  const share = useShareWorkspaceItem(meetingId);

  if (!adapter)
    return <Empty compact announce title={t('errors.unavailable')} />;

  return (
    <div className={cn('flex min-h-0 flex-col gap-3', fillHeight && 'flex-1')}>
      <Tabs
        className="shrink-0"
        value={adapter.app}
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
      {unavailable.length > 0 && (
        <p className="shrink-0 text-muted-foreground text-sm">
          {t('errors.unavailable_apps', {
            apps: format.list(
              unavailable.map((entry) => t(`apps.${entry.labelKey}`)),
              { type: 'conjunction' }
            ),
          })}
        </p>
      )}
      <div className="flex shrink-0 items-center gap-2">
        <div className="min-w-0 flex-1">
          <Input
            aria-label={t('search_label')}
            startAdornment={<Search />}
            placeholder={t(`search_placeholder.${adapter.labelKey}`)}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        {toolbar?.(adapter)}
      </div>
      {children?.(adapter)}
      {share.isError && (
        <Alert variant="destructive" className="shrink-0">
          <AlertDescription>
            {t(`errors.${workspaceItemFailure(share.error)}`)}
          </AlertDescription>
        </Alert>
      )}
      <div
        className={
          fillHeight
            ? 'min-h-0 flex-1 overflow-y-auto'
            : 'max-h-80 min-h-32 overflow-y-auto'
        }
      >
        <WorkspaceItemList
          key={adapter.app}
          adapter={adapter}
          meetingId={meetingId}
          q={q}
          busy={share.isPending}
          onPick={(choice, wsId) =>
            share.mutate({ adapter, choice, wsId }, { onSuccess: onShared })
          }
        />
      </div>
    </div>
  );
}
