'use client';

import { createContext, useContext } from 'react';

export type MeetToolContextValue = {
  meetingId: string;
  accountId: string;
  /** Anonymous guests may vote in polls; account-only tools show a sign-in state. */
  requiresAccount: boolean;
  /** Host or co-host: may start and run activities for the room. */
  canManage: boolean;
  /**
   * May run the room-shared live activities. Wider than `canManage`: it also
   * covers a workspace admin in someone else's meeting, as the room decides.
   */
  canRunActivities?: boolean;
  /** Whether Mira activity drafting is available to this signed-in manager. */
  canDraftWithMira?: boolean;
  /** False when the call is not live; tools must not query the room then. */
  enabled: boolean;
  /** This person's id in the room, which room-shared tools record as the author. */
  selfUserId?: string | null;
  /** People in the room by room id, so shared tools can show names. */
  people?: Readonly<Record<string, { displayName?: string } | undefined>>;
  /** Milliseconds the room's clock runs ahead of this device, once measured. */
  clockSkew?: number;
  close: () => void;
};

const MeetToolContext = createContext<MeetToolContextValue | null>(null);

export const MeetToolProvider = MeetToolContext.Provider;

/**
 * The room's clock offset for countdowns, or undefined until the room has
 * reported its clock. Room deadlines are in room time, so a device clock
 * that runs fast or slow must not end a countdown early or late.
 */
export function useRoomClockSkew(): number | undefined {
  return useContext(MeetToolContext)?.clockSkew;
}

export function useMeetTool(): MeetToolContextValue {
  const value = useContext(MeetToolContext);
  if (!value) throw new Error('useMeetTool must be used inside the tools hub');
  return value;
}
