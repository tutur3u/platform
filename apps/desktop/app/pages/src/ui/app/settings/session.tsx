import {
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from '@tanstack/react-query';
import { type ReactNode, useLayoutEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { onChange, onClear } from '../../this-mac';
import { startAppChoices } from '../choices/choices-api';
import { followAppearance } from '../look/look-api';
import { startNotices } from '../notices/notices-api';
import { startAhead } from './start-ahead';

/** A lock or a different account ends the entire dialog's cache and local
 * state. Late answers can reach only the discarded client. The router and
 * the window's theme stay in place. */
export function SettingsSession({ children }: { children: ReactNode }) {
  const parent = useQueryClient();
  const [client, setClient] = useState<QueryClient | null>(null);
  useLayoutEffect(() => {
    let current: QueryClient | null = null;
    let stop = () => {};
    const open = () => {
      if (current) return;
      const next = new QueryClient({
        defaultOptions: parent.getDefaultOptions(),
      });
      current = next;
      const appearance = followAppearance(parent, next);
      const choices = startAppChoices(next);
      const notices = startNotices(next);
      stop = () => {
        appearance();
        choices();
        notices();
        next.clear();
      };
      setClient(next);
      void startAhead(next, () => current === next);
    };
    const clear = onClear(() => {
      current = null;
      flushSync(() => setClient(null));
      stop();
      stop = () => {};
    });
    const change = onChange(open);
    open();
    return () => {
      current = null;
      clear();
      change();
      stop();
    };
  }, [parent]);
  return client ? (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  ) : null;
}
