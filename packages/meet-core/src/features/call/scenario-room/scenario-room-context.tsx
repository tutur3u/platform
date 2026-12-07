'use client';

import {
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useState,
} from 'react';

export type ScenarioSessionModeValue = 'dedicated' | 'activity';

/** Server-resolved scenario state for one room, from the room page model. */
export type ScenarioRoomState = {
  /** A dedicated scenario room: Scenario practice is the room's purpose. */
  scenarioRoom: boolean;
  scenarioSessionMode: ScenarioSessionModeValue | null;
  /** A dedicated room or an ordinary room with a locked scenario snapshot. */
  scenarioActive: boolean;
  /** The meeting's host, who facilitates and owns the private notes. */
  isHost: boolean;
  /** The room policy's notes access; false hides every notes surface. */
  canReadNotes: boolean;
};

export type ScenarioRoomValue = ScenarioRoomState & {
  /** Records a snapshot this host just locked for an ordinary room. */
  markActivityLocked: () => void;
};

const ORDINARY_ROOM: ScenarioRoomValue = {
  scenarioRoom: false,
  scenarioSessionMode: null,
  scenarioActive: false,
  isHost: false,
  canReadNotes: false,
  markActivityLocked: () => {},
};

const ScenarioRoomContext = createContext<ScenarioRoomValue>(ORDINARY_ROOM);

/**
 * Exposes the room's scenario state to the call. Outside a provider every
 * reader sees an ordinary room.
 */
export function ScenarioRoomProvider({
  scenarioRoom = false,
  scenarioSessionMode = null,
  isHost = false,
  canReadNotes = false,
  children,
}: {
  scenarioRoom?: boolean;
  scenarioSessionMode?: ScenarioSessionModeValue | null;
  isHost?: boolean;
  canReadNotes?: boolean;
  children: ReactNode;
}) {
  const [lockedMode, setLockedMode] = useState<ScenarioSessionModeValue | null>(
    null
  );
  const mode = scenarioSessionMode ?? lockedMode;
  const value = useMemo<ScenarioRoomValue>(
    () => ({
      scenarioRoom,
      scenarioSessionMode: mode,
      scenarioActive: scenarioRoom || mode !== null,
      isHost,
      canReadNotes,
      markActivityLocked: () => setLockedMode('activity'),
    }),
    [scenarioRoom, mode, isHost, canReadNotes]
  );
  return (
    <ScenarioRoomContext.Provider value={value}>
      {children}
    </ScenarioRoomContext.Provider>
  );
}

export function useScenarioRoom(): ScenarioRoomValue {
  return useContext(ScenarioRoomContext);
}

/**
 * True where the server applies scenario guardrails: Search, proactive Mira,
 * the public preview and shared notes stay off, so their controls are hidden.
 */
export function useScenarioGuardrails(): boolean {
  const { scenarioRoom, scenarioActive } = useScenarioRoom();
  return scenarioRoom || scenarioActive;
}
