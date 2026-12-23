'use client';

import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import { useEffect, useState } from 'react';
import type { SatelliteCurrentUserRead } from '../auth-request';

/**
 * The name and picture a page was sent without. `pending` is true for the
 * server render and hydration, so both show the same placeholder. A later read
 * for the same actor, such as after an in-app navigation, keeps the current
 * name until it settles; another actor starts pending again.
 */
export function useDeferredUser(
  read: Promise<SatelliteCurrentUserRead>,
  actorId: string
): { user: WorkspaceUser | null; profileRead: boolean; pending: boolean } {
  const [settled, setSettled] = useState<
    SatelliteCurrentUserRead & { actorId: string }
  >();

  useEffect(() => {
    let current = true;
    const settle = ({ user, profileRead }: SatelliteCurrentUserRead) => {
      if (current) setSettled({ actorId, user, profileRead });
    };
    read.then(settle, () => settle({ user: null, profileRead: false }));
    return () => {
      current = false;
    };
  }, [actorId, read]);

  return settled?.actorId === actorId
    ? { user: settled.user, profileRead: settled.profileRead, pending: false }
    : { user: null, profileRead: false, pending: true };
}
