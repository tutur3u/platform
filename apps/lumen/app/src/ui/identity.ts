import { queryOptions, useQuery } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef, useState } from 'react';
import type { Identity } from '../mind/types';
import { api } from './api';
import { useI18n } from './i18n';
import { useMindChanged } from './mind-api';

export const identityQuery = queryOptions({
  queryKey: ['mind', 'identity'],
  queryFn: () => api<Identity>('/api/mind/identity'),
  refetchInterval: (query) => query.state.data?.checking ? 400 : false,
});

/** Who the person is. Everything that shows suggestions is read again when a look through the records ends. */
export function useIdentity() {
  const { errorMessage } = useI18n();
  const changed = useMindChanged();
  const [busy, setBusy] = useState(false);
  const { data } = useQuery(identityQuery);
  const checking = data?.checking ?? false;
  const was = useRef(checking);
  useEffect(() => {
    if (was.current && !checking) void changed();
    was.current = checking;
  }, [checking, changed]);
  const save = async (body: { record?: string | null; names?: string[] } | { name: string }) => {
    setBusy(true);
    try {
      const next = await api<Identity>('/api/mind/identity', { method: 'PUT', body });
      await changed();
      return next;
    } catch (error) {
      toast.error(errorMessage(error));
      return null;
    } finally { setBusy(false); }
  };
  return { identity: data, me: data?.record ?? null, busy, save };
}
