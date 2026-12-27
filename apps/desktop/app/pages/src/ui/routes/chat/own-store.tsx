import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useEffect, useLayoutEffect, useState } from 'react';
import { onChange, onClear } from '../../this-mac';

/**
 * A page of Lumen's data with a store of its own. What it read goes with it: on
 * leaving the page, with the lock, and once somebody else signs in. So nobody
 * finds here what was read for another one, also when the next read is slow or
 * fails. The store of the app outlives all of these, so it isn't used.
 */
export function OwnStore({ children }: { children: ReactNode }) {
  const [turn, setTurn] = useState(0);
  const [isWaiting, setWaiting] = useState(false);
  useLayoutEffect(() => {
    const clear = onClear(() => {
      setTurn((last) => last + 1);
      setWaiting(true);
    });
    // It always follows: after the unlock, or when the account is known.
    const change = onChange(() => setWaiting(false));
    return () => {
      clear();
      change();
    };
  }, []);
  return isWaiting ? null : <Store key={turn}>{children}</Store>;
}

function Store({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: false,
            refetchOnWindowFocus: false,
            networkMode: 'always',
          },
          mutations: { networkMode: 'always' },
        },
      })
  );
  useEffect(() => () => client.clear(), [client]);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
