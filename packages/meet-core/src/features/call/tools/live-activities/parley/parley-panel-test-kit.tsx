import {
  ScenarioRoomProvider,
  type ScenarioSessionModeValue,
} from '../../../scenario-room/scenario-room-context';
import type { MeetToolPanelProps } from '../meet-tool';
import { ParleyPanel } from './parley-panel';

export const SCENARIO_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
export const LIBRARY_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

/** Private fields a server row carries; none may reach the room or the DOM. */
export const PRIVATE_MARKERS = [
  'SENTINEL_PRIVATE_INSTRUCTIONS_9182',
  'SENTINEL_PRIVATE_ROLE_BRIEF_7364',
  'SENTINEL_PRIVATE_RUBRIC_5521',
  'SENTINEL_PRIVATE_REFERENCE_4410',
] as const;

export const publicScenario = {
  title: 'Supplier negotiation',
  category: 'Negotiation',
  briefing: 'Agree on a delivery date.',
  roles: [
    { name: 'Buyer', controller: 'human' as const },
    { name: 'Supplier lead', controller: 'ai' as const },
  ],
};

/** A locked card as a careless server might send it, private fields included. */
export const leakyCard = {
  revision: 3,
  ...publicScenario,
  instructions: PRIVATE_MARKERS[0],
  roles: publicScenario.roles.map((role) => ({
    ...role,
    brief: PRIVATE_MARKERS[1],
  })),
  rubric: PRIVATE_MARKERS[2],
  parley_references: [PRIVATE_MARKERS[3]],
};

const scenarioRoom = {
  value: {
    scenarioRoom: false,
    scenarioSessionMode: null as ScenarioSessionModeValue | null,
    isHost: false,
    canReadNotes: true,
  },
};

export function setScenarioRoom(next: Partial<typeof scenarioRoom.value>) {
  scenarioRoom.value = {
    scenarioRoom: false,
    scenarioSessionMode: null,
    isHost: false,
    canReadNotes: true,
    ...next,
  };
}

export function ScenarioParleyPanel(props: MeetToolPanelProps) {
  return (
    <ScenarioRoomProvider {...scenarioRoom.value}>
      <ParleyPanel {...props} />
    </ScenarioRoomProvider>
  );
}
