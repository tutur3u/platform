'use client';

import { Search } from '@tuturuuu/icons';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Empty } from '@tuturuuu/ui/empty';
import { useDebounce } from '@tuturuuu/ui/hooks/use-debounce';
import { Input } from '@tuturuuu/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { WorkspaceItemAdapter } from './adapters';
import {
  useShareWorkspaceItem,
  workspaceItemFailure,
} from './use-workspace-items';
import { WorkspaceItemList } from './workspace-item-list';

/**
 * One tab per app, a search and the app's items from the meeting's
 * workspace. Choosing an item shares it with the room. Apps in `unavailable`
 * have no tab; one line under the tabs names them.
 */
export function WorkspaceItemBrowser({
  meetingId,
  adapters,
  unavailable = [],
  initialApp,
  onShared,
}: {
  meetingId: string;
  /** The apps the meeting's workspace offers, in tab order. */
  adapters: readonly WorkspaceItemAdapter[];
  /** Registered apps switched off for the meeting's workspace. */
  unavailable?: readonly WorkspaceItemAdapter[];
  initialApp?: string;
  onShared?: () => void;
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
    <div className="flex flex-col gap-3">
      <Tabs
        value={adapter.app}
        onValueChange={(next) => {
          setApp(next);
          setSearch('');
          share.reset();
        }}
      >
        <TabsList className="max-w-full justify-start overflow-x-auto">
          {adapters.map((entry) => (
            <TabsTrigger key={entry.app} value={entry.app}>
              <entry.icon className="size-4" />
              {t(`apps.${entry.labelKey}`)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {unavailable.length > 0 && (
        <p className="text-muted-foreground text-sm">
          {t('errors.unavailable_apps', {
            apps: format.list(
              unavailable.map((entry) => t(`apps.${entry.labelKey}`)),
              { type: 'conjunction' }
            ),
          })}
        </p>
      )}
      <Input
        aria-label={t('search_label')}
        startAdornment={<Search />}
        placeholder={t(`search_placeholder.${adapter.labelKey}`)}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {share.isError && (
        <Alert variant="destructive">
          <AlertDescription>
            {t(`errors.${workspaceItemFailure(share.error)}`)}
          </AlertDescription>
        </Alert>
      )}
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
  );
}
