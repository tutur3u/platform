import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronsUpDown, Folder, Layers, Pencil, Plus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { useState } from 'react';
import type { Directory, LocalProject } from '../../workspaces/catalog';
import { api } from '../api';
import { useI18n } from '../i18n';
import { rowInteractive } from './sidebar-parts';

type Form = { kind: 'workspace' } | { kind: 'project'; workspaceId: string } | { kind: 'rename'; id: string };

export function ProjectSwitcher({ compact }: { compact: boolean }) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Form>();
  const [name, setName] = useState('');
  const [project, setProject] = useState('');
  const [filter, setFilter] = useState('');
  const directory = useQuery({
    queryKey: ['workspaces'], queryFn: () => api<Directory>('/api/workspaces'),
    refetchOnWindowFocus: true,
  });
  const groups = directory.data?.workspaces ?? [];
  const current = directory.data?.current;
  const group = groups.find((ws) => ws.projects.some((item) => item.id === current));
  const active = group?.projects.find((item) => item.id === current);
  const mutation = useMutation({
    mutationFn: async (value: Form) => {
      if (value.kind === 'rename') {
        await api('/api/workspaces/' + value.id, { method: 'PATCH', body: { name } });
        return;
      }
      return api<LocalProject>('/api/workspaces', {
        method: 'POST', body: value.kind === 'project' ? { name, workspaceId: value.workspaceId } : { name, project },
      });
    },
    onSuccess: async (created) => {
      await client.invalidateQueries({ queryKey: ['workspaces'] });
      if (created) window.location.assign('/project/' + created.id + '#/data');
      else setForm(undefined);
    },
  });
  function edit(value?: Form, initial = '') {
    mutation.reset();
    setName(initial);
    setProject('');
    setForm(value);
  }
  const rename = (id: string, title: string) => (
    <Button size="icon" variant="ghost" className="size-8 shrink-0 text-muted-foreground"
      aria-label={t('spaces.renameItem', { name: title })} onClick={() => edit({ kind: 'rename', id }, title)}>
      <Pencil className="size-3.5" />
    </Button>
  );
  const query = filter.trim().toLowerCase();
  const visible = groups.map((ws) => ({ ...ws, projects: ws.projects.filter((item) =>
    !query || (ws.name + ' ' + item.name).toLowerCase().includes(query)) })).filter((ws) => ws.projects.length);
  const label = [group?.name, active?.name].filter(Boolean).join(' / ');
  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (mutation.isPending) return;
      setOpen(next);
      if (next) { setFilter(''); edit(); void directory.refetch(); }
    }}>
      <DialogTrigger asChild>
        <button type="button" title={label} aria-label={t('spaces.switch') + ' · ' + label}
          className={`flex shrink-0 items-center gap-2 rounded-xl border bg-card text-left ${rowInteractive} ${compact ? 'h-14 w-full justify-center' : 'h-14 w-full ps-[15px] pe-2'}`}>
          <Layers className="size-4 shrink-0" />
          {!compact && <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-muted-foreground text-xs">{group?.name ?? t('spaces.workspace')}</span>
              <span className="block truncate font-medium text-sm">{active?.name ?? t('spaces.switch')}</span>
            </span>
            <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
          </>}
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] grid-cols-1 overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{form ? t(`spaces.${form.kind}`) : t('spaces.switch')}</DialogTitle>
          <DialogDescription>{t('spaces.local')}</DialogDescription>
        </DialogHeader>
        {form ? (
          <form className="grid min-w-0 gap-4" onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() && (form.kind !== 'workspace' || project.trim()) && !mutation.isPending) mutation.mutate(form);
          }}>
            <label className="grid gap-2 text-sm">{t('spaces.name')}
              <Input autoFocus required maxLength={72} value={name} onChange={(event) => setName(event.target.value)} />
            </label>
            {form.kind === 'workspace' && <label className="grid gap-2 text-sm">{t('spaces.first')}
              <Input required maxLength={72} value={project} onChange={(event) => setProject(event.target.value)} />
            </label>}
            {mutation.error && <p role="alert" className="text-destructive text-sm">{errorMessage(mutation.error)}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" disabled={mutation.isPending} onClick={() => edit()}>{t('app.cancel')}</Button>
              <Button type="submit" disabled={mutation.isPending || !name.trim() || (form.kind === 'workspace' && !project.trim())}>
                {t(form.kind === 'rename' ? 'app.save' : 'spaces.create')}
              </Button>
            </div>
          </form>
        ) : <>
          <Input placeholder={t('spaces.find')} aria-label={t('spaces.find')} value={filter} onChange={(event) => setFilter(event.target.value)} />
          <div className="max-h-[48dvh] min-w-0 space-y-4 overflow-auto">
            {directory.error && <p role="alert">{errorMessage(directory.error)}</p>}
            {!visible.length && !directory.error && <p className="text-muted-foreground text-sm">{t(directory.isPending ? 'app.loading' : 'spaces.empty')}</p>}
            {visible.map((ws) => (
              <section key={ws.id}>
                <div className="flex items-center gap-1 px-1">
                  <h3 className="min-w-0 flex-1 truncate font-semibold text-sm">{ws.name}</h3>
                  {rename(ws.id, ws.name)}
                  <Button size="sm" variant="ghost" className="text-xs" onClick={() => edit({ kind: 'project', workspaceId: ws.id })}>
                    <Plus />{t('spaces.project')}
                  </Button>
                </div>
                {ws.projects.map((item) => (
                  <div key={item.id} className="mt-1 flex items-center rounded-lg pr-1 data-[active=true]:bg-muted" data-active={item.id === current}>
                    <a href={item.id === directory.data?.root ? '/#/data' : '/project/' + item.id + '#/data'} aria-current={item.id === current ? 'page' : undefined}
                      onClick={(event) => { if (item.id === current) { event.preventDefault(); setOpen(false); } }}
                      className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg p-2 text-sm ${rowInteractive}`}>
                      <Folder className="size-4 shrink-0" />
                      <span className="flex-1 truncate">{item.name}</span>
                      {item.id === current && <Check className="size-4" />}
                    </a>
                    {rename(item.id, item.name)}
                  </div>
                ))}
              </section>
            ))}
          </div>
          <Button variant="outline" onClick={() => edit({ kind: 'workspace' })}><Plus />{t('spaces.workspace')}</Button>
        </>}
      </DialogContent>
    </Dialog>
  );
}
