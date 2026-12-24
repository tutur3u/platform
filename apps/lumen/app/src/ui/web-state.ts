import { type QueryClient, queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { WebStatus } from '../web/service';
import { isOurs } from '../web/types';
import { api } from './api';
import { preferenceKey } from './preferences';

export const webQuery = queryOptions({ queryKey: ['web'], queryFn: () => api<WebStatus>('/api/web'), staleTime: 0, refetchOnWindowFocus: 'always' });
const channelName = () => preferenceKey('lumen-web-changed');

/** This window changed something about the web. It reads it again, and so do the other windows of this project. */
export function webChanged(client: QueryClient, on?: boolean) {
  if (on !== undefined) client.setQueryData(webQuery.queryKey, (known) => known && { ...known, on });
  try {
    const channel = new BroadcastChannel(channelName());
    // Only that something changed. Every window asks Lumen itself.
    channel.postMessage(true);
    channel.close();
  } catch { /* The others read it again when a person goes to them. */ }
  return client.invalidateQueries({ queryKey: webQuery.queryKey });
}

/** What Lumen says about the web. It can be turned on in another window, so it is asked again whenever one says so or a person comes to this one. */
export function useWebStatus() {
  const client = useQueryClient();
  const status = useQuery(webQuery);
  useEffect(() => {
    const look = () => { void client.invalidateQueries({ queryKey: webQuery.queryKey }); };
    let channel: BroadcastChannel | undefined;
    try { channel = new BroadcastChannel(channelName()); channel.onmessage = look; } catch { /* As above. */ }
    window.addEventListener('focus', look);
    return () => { window.removeEventListener('focus', look); channel?.close(); };
  }, [client]);
  return status;
}

/** Whether a provider is closed to this project, as it used the web. Lumen itself refuses it too. */
export function useClosed() {
  const used = useWebStatus().data?.used === true;
  return (provider?: string | null) => used && isOurs(provider);
}
