import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { useState } from 'react';
import type { Directory, LocalProject } from '../../workspaces/catalog';
import { api } from '../api';
import { useI18n } from '../i18n';
import { DeleteProject, RecentlyDeleted, type Target } from './project-delete';
import { ProjectList } from './project-list';
import { ProjectStart } from './project-start';
import { useSamePage } from '../lib/same-page';

export const workspacesQuery = queryOptions({
  queryKey: ['workspaces'], queryFn: () => api<Directory>('/api/workspaces?window=1'), refetchOnWindowFocus: true,
});

/** The address of a project. The first one lives at the root. */
export const projectHref = (id: string, root?: string, page = '/home') => `${id === root ? '/' : `/project/${id}`}#${page}`;

type Form = { kind: 'workspace' } | { kind: 'project'; workspaceId: string } | { kind: 'rename'; id: string; name: string };

/** Everything about workspaces and projects: create, rename, put in order, delete and restore. */
export function ProjectSettings() {
  const { t, errorMessage } = useI18n();
  const [form, setForm] = useState<Form>();
  const [target, setTarget] = useState<Target>();
  const [filter, setFilter] = useState('');
  const directory = useQuery(workspacesQuery);
  const page = useSamePage();
  const { workspaces = [], current, root } = directory.data ?? {};
  const query = filter.trim().toLowerCase();
  const visible = workspaces.map((ws) => ({ ...ws, projects: ws.projects.filter((item) => !query || `${ws.name} ${item.name}`.toLowerCase().includes(query)) }))
    .filter((ws) => ws.projects.length || !query || ws.name.toLowerCase().includes(query));
  function gone(ids: string[]) {
    setTarget(undefined);
    if (!current || !ids.includes(current)) return;
    // The open project was deleted, so this window moves to the nearest one left.
    const left = workspaces.flatMap((ws) => ws.projects).filter((item) => !ids.includes(item.id));
    const group = workspaces.find((ws) => ws.projects.some((item) => item.id === current));
    const next = left.find((item) => item.workspaceId === group?.id) ?? left.find((item) => item.id === root)
      ?? left.toSorted((a, b) => (b.used ?? 0) - (a.used ?? 0))[0];
    if (next) window.location.assign(projectHref(next.id, root));
  }
  return (
    <>
      <div className="space-y-3">
        <p className="max-w-3xl text-muted-foreground text-sm">{t('spaces.about')}</p>
        <div className="flex flex-wrap gap-2">
          <Input type="search" className="min-w-48 flex-1" placeholder={t('spaces.find')} aria-label={t('spaces.findWhat')} value={filter} onChange={(event) => setFilter(event.target.value)} />
          <Button onClick={() => setForm({ kind: 'workspace' })}><Plus aria-hidden="true" />{t('spaces.workspace')}</Button>
        </div>
      </div>
      {directory.error && <p role="alert">{errorMessage(directory.error)}</p>}
      {directory.data && !visible.length && <p className="text-muted-foreground text-sm">{t('spaces.empty')}</p>}
      {directory.data && <ProjectList list={directory.data} shown={visible} href={(id) => projectHref(id, root, page)} onDelete={setTarget}
        onRename={({ id, name }) => setForm({ kind: 'rename', id, name })} onAdd={(workspaceId) => setForm({ kind: 'project', workspaceId })} />}
      {directory.data && <ProjectStart list={directory.data} />}
      <RecentlyDeleted />
      <Dialog open={Boolean(form)} onOpenChange={(open) => { if (!open) setForm(undefined); }}>
        <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
          <DialogHeader><DialogTitle>{form && t(`spaces.${form.kind}`)}</DialogTitle></DialogHeader>
          {form && <NameForm form={form} close={() => setForm(undefined)} />}
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(target)} onOpenChange={(open) => { if (!open) setTarget(undefined); }}>
        <DialogContent data-asks="" className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{target && t('spaces.deleteTitle', { name: target.name })}</DialogTitle>
            <DialogDescription className="sr-only">{t('spaces.deleteStops')}</DialogDescription>
          </DialogHeader>
          {target && <DeleteProject target={target} onCancel={() => setTarget(undefined)} onDeleted={gone} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function NameForm({ form, close }: { form: Form; close: () => void }) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const [name, setName] = useState(form.kind === 'rename' ? form.name : '');
  const [project, setProject] = useState('');
  const save = useMutation({
    mutationFn: async () => {
      if (form.kind === 'rename') return void await api(`/api/workspaces/${form.id}`, { method: 'PATCH', body: { name } });
      return api<LocalProject>('/api/workspaces', { method: 'POST', body: form.kind === 'project' ? { name, workspaceId: form.workspaceId } : { name, project } });
    },
    onSuccess: async (created) => {
      await client.invalidateQueries({ queryKey: ['workspaces'] });
      if (created) window.location.assign(projectHref(created.id));
      else close();
    },
  });
  const ready = name.trim() && (form.kind !== 'workspace' || project.trim());
  return (
    <form className="grid min-w-0 gap-4" onSubmit={(event) => { event.preventDefault(); if (ready && !save.isPending) save.mutate(); }}>
      <label className="grid gap-2 text-sm">{t('spaces.name')}
        <Input autoFocus required maxLength={72} value={name} placeholder={t(form.kind === 'workspace' ? 'hint.workspace' : 'hint.project')} onChange={(event) => setName(event.target.value)} />
      </label>
      {form.kind === 'workspace' && <label className="grid gap-2 text-sm">{t('spaces.first')}
        <Input required maxLength={72} value={project} placeholder={t('hint.project')} onChange={(event) => setProject(event.target.value)} />
      </label>}
      {save.error && <p role="alert" className="text-destructive text-sm">{errorMessage(save.error)}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" disabled={save.isPending} onClick={close}>{t('app.cancel')}</Button>
        <Button type="submit" disabled={save.isPending || !ready}>{t(form.kind === 'rename' ? 'app.save' : 'spaces.create')}</Button>
      </div>
    </form>
  );
}
