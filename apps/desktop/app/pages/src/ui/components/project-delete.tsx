import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArchiveRestore, Trash2, TriangleAlert } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Progress } from '@tuturuuu/ui/progress';
import { toast } from '@tuturuuu/ui/sonner';
import { useState } from 'react';
import type { LocalProject } from '../../workspaces/catalog';
import type { Contents, DeletedProject } from '../../workspaces/trash';
import { api } from '../api';
import { useI18n } from '../i18n';
import { forgetProjects } from '../saved-preferences';
import { SettingsSection } from './settings-section';

const DAY = 86_400_000;
export interface Target { id: string; name: string; /** A workspace without projects. */ empty?: boolean; /** The first project goes too, alone or with others. */ first?: { name: string; alone: boolean } }
interface Deleted { days: number; projects: DeletedProject[] }
export const deletedQuery = { queryKey: ['workspaces', 'deleted'], queryFn: () => api<Deleted>('/api/deleted-projects') };

/** Says what goes, and asks for the name when there is something to lose. */
export function DeleteProject({ target, onCancel, onDeleted }: { target: Target; onCancel: () => void; onDeleted: (ids: string[]) => void }) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const [typed, setTyped] = useState('');
  const days = useQuery(deletedQuery).data?.days ?? 30;
  const contents = useQuery({ queryKey: ['workspaces', 'contents', target.id], queryFn: () => api<Contents>(`/api/workspaces/${target.id}/contents`), staleTime: 0 });
  const has = contents.data;
  const filled = has ? has.records + has.chats + has.memories > 0 : true;
  const remove = useMutation({
    mutationFn: () => api<{ ids: string[] }>(`/api/workspaces/${target.id}/delete`, { method: 'POST', body: { name: typed } }),
    onSuccess: async ({ ids }) => {
      toast.success(t(target.empty ? 'spaces.emptyDeleted' : 'spaces.deleted', { name: target.name }));
      // First, so that a window whose own project went is on its way before it hears that from another request.
      onDeleted(ids);
      await client.invalidateQueries({ queryKey: ['workspaces'] });
    },
  });
  return (
    <form className="grid min-w-0 gap-4" onSubmit={(event) => { event.preventDefault(); if (has && !remove.isPending) remove.mutate(); }}>
      <div className="space-y-2 text-sm">
        {has && filled && <p className="flex items-start gap-2 font-medium"><TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />{t('spaces.has', { records: has.records, chats: has.chats, memories: has.memories })}</p>}
        {target.empty ? <p>{t('spaces.emptyHint')}</p> : <>
          <p className="flex items-start gap-2"><ArchiveRestore aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />{t(target.first?.alone ? 'spaces.firstHint' : 'spaces.deleteHint', { days })}</p>
          {target.first && !target.first.alone && <p>{t('spaces.firstAmong', { name: target.first.name })}</p>}
          <p className="text-muted-foreground">{t('spaces.deleteStops')}</p>
        </>}
      </div>
      {has && filled && <label className="grid gap-2 text-sm"><span className="break-words">{t('spaces.typeName', { name: target.name })}</span>
        <Input autoFocus autoComplete="off" value={typed} placeholder={target.name} onChange={(event) => setTyped(event.target.value)} /></label>}
      {(contents.error || remove.error) && <p role="alert" className="text-destructive text-sm">{errorMessage(contents.error ?? remove.error)}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" disabled={remove.isPending} onClick={onCancel}>{t('app.cancel')}</Button>
        <Button type="submit" variant="destructive" disabled={!has || remove.isPending || (filled && typed.trim() !== target.name)}>{t('spaces.delete')}</Button>
      </div>
    </form>
  );
}

/** Deleted projects, each with a way back until it is erased. */
export function RecentlyDeleted() {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const [erasing, setErasing] = useState<string>();
  const deleted = useQuery(deletedQuery);
  const done = () => client.invalidateQueries({ queryKey: ['workspaces'] });
  const act = useMutation({
    mutationFn: async ({ item, erase }: { item: DeletedProject; erase: boolean }) => {
      if (!erase) return toast.success(t('spaces.restored', { name: (await api<LocalProject>(`/api/deleted-projects/${item.id}/restore`, { method: 'POST', body: {} })).name }));
      await api(`/api/deleted-projects/${item.id}`, { method: 'DELETE' });
      forgetProjects([item.id]);
      toast.success(t('spaces.erased', { name: item.name }));
    },
    onSuccess: () => setErasing(undefined),
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: done,
  });
  if (!deleted.data?.projects.length) return null;
  const { days, projects } = deleted.data;
  return (
    <SettingsSection id="deleted-projects" title={t('spaces.recent')} description={projects.some((item) => !item.first) ? t('spaces.recentHint', { days }) : undefined}>
        {projects.map((item) => {
          const left = Math.max(0, Math.ceil((item.deletedAt + days * DAY - Date.now()) / DAY));
          return <div key={item.id} className="space-y-2 p-4 md:px-5">
          <div className="flex items-center gap-1">
            <div className="min-w-0 flex-1"><p className="truncate text-sm">{item.workspace} / {item.name}</p>
              {item.first ? <p className="text-muted-foreground text-xs">{t('spaces.firstStays')}</p>
                : <div className="flex items-center gap-2 text-muted-foreground text-xs tabular-nums"><Progress className="h-1.5 w-16" aria-hidden="true" value={100 * Math.min(1, left / days)} />{t('spaces.left', { n: left })}</div>}</div>
            <Button size="sm" variant="ghost" disabled={act.isPending} onClick={() => act.mutate({ item, erase: false })}><ArchiveRestore aria-hidden="true" />{t('spaces.restore')}</Button>
            {!item.first && <Button size="icon" variant="ghost" className="size-8" disabled={act.isPending} aria-expanded={erasing === item.id} aria-label={`${t('spaces.erase')}: ${item.name}`} title={t('spaces.erase')}
              onClick={() => setErasing(erasing === item.id ? undefined : item.id)}><Trash2 aria-hidden="true" className="size-3.5" /></Button>}
          </div>
          {erasing === item.id && <div role="alertdialog" aria-label={t('spaces.eraseTitle', { name: item.name })} className="space-y-3 rounded-lg border border-destructive/50 p-3 text-sm">
            <p className="font-medium">{t('spaces.eraseTitle', { name: item.name })}</p><p>{t('spaces.eraseHint')}</p>
            <div className="flex justify-end gap-2"><Button size="sm" variant="ghost" disabled={act.isPending} onClick={() => setErasing(undefined)}>{t('app.cancel')}</Button>
              <Button size="sm" variant="destructive" disabled={act.isPending} onClick={() => act.mutate({ item, erase: true })}>{t('spaces.erase')}</Button></div>
          </div>}
        </div>;
        })}
    </SettingsSection>
  );
}
