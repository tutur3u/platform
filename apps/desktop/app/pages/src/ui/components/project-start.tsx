import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import type { Directory } from '../../workspaces/catalog';
import { api } from '../api';
import { useI18n } from '../i18n';
import { SettingsRow, SettingsSection } from './settings-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

/** Which project opens with Lumen. With only one there is nothing to choose. */
export function ProjectStart({ list }: { list: Directory }) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (project: string) => api('/api/workspaces/start', { method: 'POST', body: { project } }),
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () => client.invalidateQueries({ queryKey: ['workspaces'], exact: true }),
  });
  const projects = list.workspaces.flatMap((ws) => ws.projects.map(({ id, name }) => ({ id, name: `${ws.name} / ${name}` })));
  if (projects.length < 2) return null;
  // The first project opens until something else is chosen. While it is deleted, that is the one used last.
  const value = save.variables !== undefined && save.isPending ? save.variables : list.start ?? (projects.some(({ id }) => id === list.root) ? list.root : 'last');
  return (
    <SettingsSection id="project-start" title={t('spaces.start')}>
      <SettingsRow label={<span id="project-start-label">{t('spaces.startOpen')}</span>} hint={t('spaces.startHint')}>
        <Select value={value} onValueChange={(next) => save.mutate(next)}>
          <SelectTrigger aria-labelledby="project-start-label" className="w-64 max-w-full"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="last">{t('spaces.startLast')}</SelectItem>
            {projects.map(({ id, name }) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
          </SelectContent>
        </Select>
      </SettingsRow>
    </SettingsSection>
  );
}
