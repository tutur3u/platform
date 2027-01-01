import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowUpRight } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useI18n } from '../../i18n';
import { openWebsite } from '../../places/workspace-source';
import { call } from '../../this-mac';
import { choicesQuery, openWorkspaceTasks } from './calls';
import { reasonOf } from './words';

/** The way to the tasks of the account, until this page shows them itself. */
export function WorkspaceTasks() {
  const { t } = useI18n();
  const isSignedIn = useQuery(choicesQuery).data?.signedIn === true;
  const open = useMutation({
    networkMode: 'always',
    mutationFn: openWorkspaceTasks,
    onError: (error) => void toast.error(reasonOf(error, t)),
  });
  if (!isSignedIn) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      title={t('ownTasks.onlineHint')}
      disabled={open.isPending}
      onClick={() => open.mutate()}
    >
      {t('ownTasks.online')}
      <ArrowUpRight aria-hidden="true" className="size-4" />
    </Button>
  );
}

/** The same workspace on the website, which can do more than this page. */
export function WebsiteTasks() {
  const { t } = useI18n();
  const open = async () => {
    const isOpen = await openWebsite('tasks', (name, value) =>
      call(name, value as object)
    );
    if (!isOpen) toast.error(t('ownTasks.websiteFailed'));
  };
  return (
    <Button size="sm" variant="outline" onClick={() => void open()}>
      {t('ownTasks.website')}
      <ArrowUpRight aria-hidden="true" className="size-4" />
    </Button>
  );
}

/** Fleet and the option to include local tasks belong to the personal view. */
export function WorkspaceActions({
  at, hasFleet, isBoth, show, refreshing, refresh, toggleMac,
}: {
  at: string;
  hasFleet: boolean;
  isBoth: boolean;
  show(next: string): void;
  refreshing: boolean;
  refresh(): void;
  toggleMac(): void;
}) {
  const { t } = useI18n();
  const inFleet = at === 'fleet';
  return (
    <>
      <Button size="sm" variant="ghost" disabled={refreshing} onClick={refresh}>
        {t('ownTasks.refresh')}
      </Button>
      {hasFleet && (at === 'open' || inFleet) && (
        <Button
          size="sm" variant="outline"
          onClick={() => show(inFleet ? 'open' : 'fleet')}
        >
          {t(inFleet ? 'ownTasks.open' : 'ownTasks.fleet')}
        </Button>
      )}
      {hasFleet && at === 'open' && (
        <Button
          size="sm" variant={isBoth ? 'secondary' : 'ghost'}
          aria-pressed={isBoth} onClick={toggleMac}
        >
          {t('ownTasks.both')}
        </Button>
      )}
      <WebsiteTasks />
    </>
  );
}
