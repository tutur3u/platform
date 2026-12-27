import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArchiveRestore, FolderOpen } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@tuturuuu/ui/dialog';
import { useEffect, useSyncExternalStore } from 'react';
import type { Directory } from '../../workspaces/catalog';
import { api, projectDeleted } from '../api';
import { useI18n } from '../i18n';
import { deletedQuery } from './project-delete';
import { projectHref } from './project-settings';

/**
 * Covers the window once its project was deleted somewhere else. The page stays under it, so that text someone was
 * still writing is there again after a restore.
 */
export function DeletedPage() {
  return useSyncExternalStore(projectDeleted.subscribe, projectDeleted.read) ? <Deleted /> : null;
}

function Deleted() {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const deleted = useQuery({ ...deletedQuery, refetchOnWindowFocus: true, staleTime: 0 });
  const first = deleted.data?.projects.find((item) => item.first);
  // Other places to go, without counting this window as one that uses a project.
  const list = useQuery({ queryKey: ['workspaces', 'left'], queryFn: () => api<Directory>('/api/workspaces'), staleTime: 0 });
  const next = list.data?.workspaces.flatMap((ws) => ws.projects).find((item) => item.id === list.data.opens);
  const back = () => { projectDeleted.set(false); void client.invalidateQueries(); };
  const restore = useMutation({ mutationFn: (id: string) => api(`/api/deleted-projects/${id}/restore`, { method: 'POST', body: {} }), onSuccess: back });
  // Restored in another window: this one goes on by itself.
  const restored = deleted.isFetchedAfterMount && deleted.isSuccess && !first;
  useEffect(() => { if (restored) back(); }, [restored]);
  const error = restore.error ?? list.error ?? deleted.error;
  return (
    <Dialog open>
      <DialogContent showCloseButton={false} onEscapeKeyDown={(event) => event.preventDefault()} onInteractOutside={(event) => event.preventDefault()}
        className="project-gone top-0 left-0 z-[90] grid h-dvh w-screen max-w-none translate-x-0 translate-y-0 place-content-center gap-4 overflow-y-auto rounded-none! border-0 bg-background p-6 text-center shadow-none outline-none sm:max-w-none">
        <DialogTitle className="max-w-md text-2xl wrap-anywhere">{first ? t('spaces.goneTitle', { name: first.name }) : t('spaces.gone')}</DialogTitle>
        <DialogDescription className="max-w-md text-base">{t('spaces.goneHint')}</DialogDescription>
        {error && <p role="alert" className="max-w-md text-destructive text-sm">{errorMessage(error)}</p>}
        <div className="flex max-w-md flex-wrap justify-center gap-2">
          {next && <Button asChild className="h-auto min-h-9 min-w-0 max-w-full whitespace-normal wrap-anywhere"><a href={projectHref(next.id, list.data?.root)}><FolderOpen aria-hidden="true" />{t('spaces.openNext', { name: next.name })}</a></Button>}
          {first && <Button variant="outline" disabled={restore.isPending} onClick={() => restore.mutate(first.id)}><ArchiveRestore aria-hidden="true" />{t('spaces.restore')}</Button>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
