import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import type { Found, Organization, OrganizationList, ProjectChoice, Relationship, Unlinked } from '../../../profile/types';
import { api } from '../../api';
import { useI18n } from '../../i18n';
import { counted } from '../../lib/counted';
import { useMindChanged } from '../../mind-api';

const PATH = '/api/profile/organizations';
export const organizationsQuery = queryOptions({ queryKey: ['mind', 'organizations'], queryFn: () => api<OrganizationList>(PATH) });
export const foundQuery = queryOptions({ queryKey: ['mind', 'organizations', 'find'], queryFn: () => api<Found>(`${PATH}/find`) });

/** Not under `mind`: reading it looks through every project, so it is read again only when an organization is opened or linked. */
export const unlinkedQuery = (id: string) => queryOptions({ queryKey: ['organization-links', id], queryFn: () => api<Unlinked>(`${PATH}/${id}/links`) });

export type Said = { name: string; answer: 'yes'; relationship?: Relationship } | { name: string; answer: 'no' | 'ask' } | { name: string; answer: 'same' | 'apart'; id: string };

/** Adding and choosing organizations, and answering which ones the person belongs to. `opened` gets the one that was made or changed. */
export function useOrganizations(opened: (id: string) => void) {
  const { t, errorMessage } = useI18n();
  const changed = useMindChanged();
  const client = useQueryClient();
  const onError = (error: unknown) => { toast.error(errorMessage(error)); };
  const add = useMutation({
    mutationFn: (body: { name: string; relationship?: Relationship }) => api<Organization>(PATH, { method: 'POST', body }),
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
      // The list itself says which names were joined, with an Undo. A message at the bottom cannot be pressed while a window is open.
      else if (said !== 'same') toast.success(t('find.added', { name }));
    }, onError,
  });
  const answerAll = useMutation({
    mutationFn: (body: { names: string[]; answer: 'yes' | 'no'; relationship?: Relationship }) => api<OrganizationList>(`${PATH}/answers`, { method: 'POST', body }),
    onSuccess: async (list, { names, answer: said }) => { client.setQueryData(organizationsQuery.queryKey, list); await changed(); if (said === 'yes') toast.success(t(counted('find.addedAll', names.length), { n: names.length })); }, onError,
  });
  return { add, choose, answer, answerAll, busy: add.isPending || choose.isPending || answer.isPending || answerAll.isPending };
}
export type OrganizationActions = ReturnType<typeof useOrganizations>;
