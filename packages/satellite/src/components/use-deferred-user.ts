'use client';

import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import { useEffect, useMemo, useState } from 'react';
import type { SatelliteCurrentUserRead } from '../auth-request';

/**
 * Longer than the server's own limit, so it only ends a wait that the server
 * can no longer answer: a cut connection leaves the promise pending forever.
 */
const BROWSER_LIMIT_MS = 15_000;

/**
 * The name and picture a page was sent without. `pending` is true for the
 * server render and hydration, so both show the same placeholder. A later read
 * for the same actor, such as after an in-app navigation, keeps the current
 * name until it settles; another actor starts pending again.
 *
 * `account` is who is signed in, for menus and settings. The page's access
 * checks already verified the actor, so it holds at least the id while the
 * profile is on its way, and also when it never arrives. `user` stays null
 * until a profile is known.
 */
export function useDeferredUser(
  read: Promise<SatelliteCurrentUserRead>,
  actorId: string
): {
  account: WorkspaceUser | null;
  user: WorkspaceUser | null;
  profileRead: boolean;
  pending: boolean;
} {
  const actor = useMemo<WorkspaceUser>(() => ({ id: actorId }), [actorId]);
  const [settled, setSettled] = useState<
    SatelliteCurrentUserRead & { actorId: string; lost: boolean }
  >();

  useEffect(() => {
    let current = true;
    // Losing a repeated read does not take away a name that is already known.
    const giveUp = () => {
      if (!current) return;
      setSettled((known) =>
        known?.actorId === actorId
          ? known
          : { actorId, user: null, profileRead: false, lost: true }
      );
    };
    const limit = setTimeout(giveUp, BROWSER_LIMIT_MS);
    read.then(({ user, profileRead }) => {
      clearTimeout(limit);
      if (current) setSettled({ actorId, user, profileRead, lost: false });
    }, giveUp);
    return () => {
      current = false;
      clearTimeout(limit);
    };
  }, [actorId, read]);

  if (settled?.actorId !== actorId)
    return { account: actor, user: null, profileRead: false, pending: true };
  return {
    account: settled.lost ? actor : settled.user,
    user: settled.user,
    profileRead: settled.profileRead,
    pending: false,
  };
}
