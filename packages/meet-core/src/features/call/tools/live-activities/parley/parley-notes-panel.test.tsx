// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closeRoom, renderPanel, room, strings } from '../activity-test-kit';
import {
  publicScenario,
  SCENARIO_ID,
  ScenarioParleyPanel,
  setScenarioRoom,
} from './parley-panel-test-kit';

const api = vi.hoisted(() => ({
  card: vi.fn(),
  scenarios: vi.fn(),
  notes: vi.fn(),
  createNote: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/meet-call', () => ({
  getMeetScenarioCard: api.card,
  lockMeetScenarioSnapshot: vi.fn(),
  listMeetParleyScenarios: api.scenarios,
  listMeetScenarioNotes: api.notes,
  createMeetScenarioNote: api.createNote,
}));
vi.mock('../panel-frame', () => ({
  LiveActivityPanelFrame: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));

const t = strings.parley.notes;
const shown = {
  snapshot: {
    parley: { scenario: publicScenario, scenarioId: SCENARIO_ID, claims: [] },
  },
};

beforeEach(() => {
  api.card.mockResolvedValue({ revision: 1, ...publicScenario });
  api.scenarios.mockResolvedValue({ scenarios: [] });
  api.notes.mockResolvedValue({
    notes: [
      {
        id: 'note-1',
        kind: 'decision',
        content: 'Buyer accepted the June date.',
        created_at: '2026-12-07T00:00:00.000Z',
      },
    ],
    total: 1,
    decisions: 1,
    hasMore: false,
  });
});
afterEach(() => {
  cleanup();
  closeRoom();
  vi.resetAllMocks();
});

it.each([
  [
    'the policy withholds notes',
    {
      scenarioRoom: true,
      scenarioSessionMode: 'dedicated' as const,
      isHost: true,
      canReadNotes: false,
    },
    true,
  ],
  [
    'a co-host runs the room',
    {
      scenarioRoom: true,
      scenarioSessionMode: 'dedicated' as const,
      isHost: false,
    },
    true,
  ],
  ['no scenario is locked', { isHost: true }, true],
  [
    'an attendee is watching',
    {
      scenarioRoom: true,
      scenarioSessionMode: 'dedicated' as const,
      isHost: false,
    },
    false,
  ],
])(
  'INV-22: hides facilitator notes and never reads them when %s',
  async (_label, scenario, manager) => {
    setScenarioRoom(scenario);
    renderPanel(ScenarioParleyPanel, manager);
    room({ manager, ...shown });
    await waitFor(() =>
      expect(screen.getByText(publicScenario.title)).toBeTruthy()
    );
    expect(screen.queryByText(t.title)).toBeNull();
    expect(screen.queryByPlaceholderText(t.placeholder)).toBeNull();
    expect(api.notes).not.toHaveBeenCalled();
    expect(api.createNote).not.toHaveBeenCalled();
  }
);

it('INV-22: the facilitator reads and adds private notes in the activity', async () => {
  setScenarioRoom({
    scenarioRoom: true,
    scenarioSessionMode: 'dedicated',
    isHost: true,
  });
  api.createNote.mockResolvedValue({
    note: {
      id: 'note-2',
      kind: 'observation',
      content: 'Seller anchored high.',
      created_at: '2026-12-07T00:01:00.000Z',
    },
  });
  renderPanel(ScenarioParleyPanel, true);
  room({ manager: true, ...shown });
  expect(await screen.findByText('Buyer accepted the June date.')).toBeTruthy();
  expect(api.notes).toHaveBeenCalledWith(expect.any(String), { page: 0 });
  const box = screen.getByPlaceholderText(t.placeholder);
  expect(box.getAttribute('maxlength')).toBe('8000');
  expect(
    (screen.getByRole('button', { name: t.save }) as HTMLButtonElement).disabled
  ).toBe(true);
  fireEvent.click(
    within(screen.getByLabelText(t.kind)).getByRole('radio', {
      name: t.kinds.debrief,
    })
  );
  fireEvent.change(box, { target: { value: '  Seller anchored high.  ' } });
  fireEvent.click(screen.getByRole('button', { name: t.save }));
  await waitFor(() =>
    expect(api.createNote).toHaveBeenCalledWith(expect.any(String), {
      kind: 'debrief',
      content: 'Seller anchored high.',
    })
  );
  await waitFor(() => expect(api.notes).toHaveBeenCalledTimes(2));
});
