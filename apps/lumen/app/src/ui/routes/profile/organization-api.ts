import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import type { Answer, Found, Organization, OrganizationList, ProjectChoice } from '../../../profile/types';
import { api } from '../../api';
import { useI18n } from '../../i18n';
import { useMindChanged } from '../../mind-api';

const PATH = '/api/profile/organizations';
export const organizationsQuery = queryOptions({ queryKey: ['mind', 'organizations'], queryFn: () => api<OrganizationList>(PATH) });
export const foundQuery = queryOptions({ queryKey: ['mind', 'organizations', 'find'], queryFn: () => api<Found>(`${PATH}/find`) });

export type Said = { name: string; answer: Answer | 'yes' | 'ask' } | { name: string; answer: 'same' | 'apart'; id: string };

/** Adding and choosing organizations, and answering which ones the person belongs to. `opened` gets the one that was made or changed. */
export function useOrganizations(opened: (id: string) => void) {
  const { t, errorMessage } = useI18n();
  const changed = useMindChanged();
  const client = useQueryClient();
  const onError = (error: unknown) => { toast.error(errorMessage(error)); };
  const add = useMutation({
    mutationFn: (name: string) => api<Organization>(PATH, { method: 'POST', body: { name } }),
    onSuccess: async ({ id }) => { await changed(); opened(id); }, onError,
  });
  const choose = useMutation({
    mutationFn: (body: { primary?: string | null; project?: ProjectChoice }) => api<OrganizationList>(`${PATH}/chosen`, { method: 'PUT', body }),
    onSuccess: async (list) => { client.setQueryData(organizationsQuery.queryKey, list); await changed(); }, onError,
  });
  const answer = useMutation({
    mutationFn: (body: Said) => api<OrganizationList & { organization: Organization | null }>(`${PATH}/answer`, { method: 'POST', body }),
    onSuccess: async ({ organization }, { name, answer: said }) => {
      await changed();
      if (organization) opened(organization.id);
      if (!organization) return;
      if (said === 'apart') toast.success(t('mind.undone'));
      else toast.success(t(said === 'same' ? 'find.joined' : 'find.added', { name, to: organization.name }), said === 'same'
        ? { duration: 10_000, action: { label: t('app.undo'), onClick: () => answer.mutate({ name, answer: 'apart', id: organization.id }) } } : undefined);
    }, onError,
  });
  return { add, choose, answer, busy: add.isPending || choose.isPending || answer.isPending };
}
export type OrganizationActions = ReturnType<typeof useOrganizations>;
