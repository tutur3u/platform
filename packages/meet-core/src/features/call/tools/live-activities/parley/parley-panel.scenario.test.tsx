// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import vi_ from '../../../../../../../../apps/meet/messages/vi.json';
import {
  closeRoom,
  lastRequestId,
  renderPanel,
  room,
  sent,
  strings,
} from '../activity-test-kit';
import {
  LIBRARY_ID,
  leakyCard,
  PRIVATE_MARKERS,
  publicScenario,
  SCENARIO_ID,
  ScenarioParleyPanel,
  setScenarioRoom,
} from './parley-panel-test-kit';

const api = vi.hoisted(() => ({
  card: vi.fn(),
  lock: vi.fn(),
  scenarios: vi.fn(),
  notes: vi.fn(),
  createNote: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/meet-call', () => ({
  getMeetScenarioCard: api.card,
  lockMeetScenarioSnapshot: api.lock,
  listMeetParleyScenarios: api.scenarios,
  listMeetScenarioNotes: api.notes,
  createMeetScenarioNote: api.createNote,
}));
vi.mock('../panel-frame', () => ({
  LiveActivityPanelFrame: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));

const t = strings.parley;

beforeEach(() => {
  setScenarioRoom({});
  api.notes.mockResolvedValue({
    notes: [],
    total: 0,
    decisions: 0,
    hasMore: false,
  });
});
afterEach(() => {
  cleanup();
  closeRoom();
  vi.resetAllMocks();
});

function expectNoPrivateFields() {
  const wire = JSON.stringify(sent());
  for (const marker of PRIVATE_MARKERS) {
    expect(document.body.innerHTML).not.toContain(marker);
    expect(wire).not.toContain(marker);
  }
}

const presented = (extra: Record<string, unknown> = {}) => ({
  snapshot: {
    parley: {
      scenario: { ...publicScenario, category: null },
      scenarioId: SCENARIO_ID,
      claims: [],
      ...extra,
    },
  },
});

it('INV-26: converges the activity title in English and Vietnamese', () => {
  expect(t.title).toBe('Scenario practice');
  expect(vi_.meet.call.live_activities.parley.title).toBe(
    'Luyện tập tình huống'
  );
});

it('NB-6: labels a participant’s card by its source without reading the locked card', () => {
  setScenarioRoom({ scenarioRoom: true, scenarioSessionMode: 'dedicated' });
  renderPanel(ScenarioParleyPanel, false);
  room(presented({ source: 'session', phase: 'live' }));
  expect(screen.getByText(t.session_scenario)).toBeTruthy();
  expect(screen.queryByText(t.host_provided)).toBeNull();
  expect(screen.getByText(t.phases.live)).toBeTruthy();
  expect(screen.getByText(t.ai_notice)).toBeTruthy();
  // A null category renders nothing in its place.
  expect(document.body.textContent).not.toContain('null');
  room(presented());
  expect(screen.getByText(t.host_provided)).toBeTruthy();
  expect(screen.getByText(t.phases.briefing)).toBeTruthy();
  expect(api.card).not.toHaveBeenCalled();
  expect(api.notes).not.toHaveBeenCalled();
  expect(screen.queryByRole('radio', { name: t.phases.debrief })).toBeNull();
});

it('INV-26: a dedicated room’s host shows the server’s locked card with only public fields', async () => {
  setScenarioRoom({
    scenarioRoom: true,
    scenarioSessionMode: 'dedicated',
    isHost: true,
  });
  api.card.mockResolvedValue(leakyCard);
  renderPanel(ScenarioParleyPanel, true);
  room({ manager: true });
  fireEvent.click(await screen.findByRole('button', { name: t.show_briefing }));
  expect(sent()).toEqual([
    {
      kind: 'parley.present',
      scenario: publicScenario,
      source: 'session',
      revision: 3,
    },
  ]);
  expect(screen.queryByLabelText(t.search)).toBeNull();
  expectNoPrivateFields();
});

it('INV-26: sends the scenario id with every phase change and clear, and reports a refused late clear', async () => {
  setScenarioRoom({ scenarioRoom: true, scenarioSessionMode: 'dedicated' });
  api.card.mockResolvedValue({
    revision: 3,
    ...publicScenario,
    category: null,
  });
  renderPanel(ScenarioParleyPanel, true);
  const store = room({ manager: true, ...presented({ source: 'session' }) });
  fireEvent.click(screen.getByRole('radio', { name: t.phases.live }));
  fireEvent.click(screen.getByRole('radio', { name: t.phases.debrief }));
  fireEvent.click(screen.getByRole('button', { name: t.end }));
  expect(sent()).toEqual([
    { kind: 'parley.phase', scenarioId: SCENARIO_ID, phase: 'live' },
    { kind: 'parley.phase', scenarioId: SCENARIO_ID, phase: 'debrief' },
    { kind: 'parley.present', scenario: null, scenarioId: SCENARIO_ID },
  ]);
  act(() =>
    store.receive({
      type: 'error',
      error: 'activity_parley_scenario_changed',
      requestId: lastRequestId(),
    })
  );
  expect(screen.getByText(strings.errors.parley_changed)).toBeTruthy();
  // The card on show matches the locked card, so no correction is offered.
  await waitFor(() => expect(api.card).toHaveBeenCalledOnce());
  expect(screen.queryByText(t.not_session_card)).toBeNull();
});

it('NB-6: a host whose room shows another card is offered the locked one, whatever its source', async () => {
  setScenarioRoom({ scenarioSessionMode: 'activity', isHost: true });
  api.card.mockResolvedValue({ revision: 1, ...publicScenario });
  renderPanel(ScenarioParleyPanel, true);
  room({
    manager: true,
    snapshot: {
      parley: {
        scenario: { ...publicScenario, briefing: 'Something else.' },
        scenarioId: SCENARIO_ID,
        source: 'session',
        claims: [],
      },
    },
  });
  expect(await screen.findByText(t.not_session_card)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t.show_briefing }));
  expect(sent().at(-1)).toMatchObject({ source: 'session', revision: 1 });
});

it('INV-26: the host locks a library scenario once and presents the server card', async () => {
  setScenarioRoom({ isHost: true });
  api.scenarios.mockResolvedValue({
    scenarios: [{ id: LIBRARY_ID, ...publicScenario, category: null }],
  });
  api.lock.mockResolvedValue({ card: leakyCard });
  renderPanel(ScenarioParleyPanel, true);
  room({ manager: true });
  fireEvent.click(
    await screen.findByRole('button', { name: /Supplier negotiation/ })
  );
  fireEvent.click(screen.getByRole('button', { name: t.lock_and_present }));
  await waitFor(() =>
    expect(sent()).toEqual([
      {
        kind: 'parley.present',
        scenario: publicScenario,
        source: 'session',
        revision: 3,
      },
    ])
  );
  expect(api.lock).toHaveBeenCalledWith(expect.any(String), LIBRARY_ID);
  expectNoPrivateFields();
});

it('INV-26: a conflicting lock switches to the session’s card; co-hosts cannot lock', async () => {
  setScenarioRoom({ isHost: true });
  api.scenarios.mockResolvedValue({
    scenarios: [{ id: LIBRARY_ID, ...publicScenario }],
  });
  api.lock.mockRejectedValue(
    new InternalApiError('locked', 409, 'MEET_SCENARIO_LOCKED')
  );
  api.card.mockResolvedValue({ revision: 2, ...publicScenario });
  renderPanel(ScenarioParleyPanel, true);
  room({ manager: true });
  fireEvent.click(
    await screen.findByRole('button', { name: /Supplier negotiation/ })
  );
  fireEvent.click(screen.getByRole('button', { name: t.lock_and_present }));
  expect(
    await screen.findByRole('button', { name: t.show_briefing })
  ).toBeTruthy();
  expect(api.card).toHaveBeenCalled();
  cleanup();
  closeRoom();

  setScenarioRoom({ isHost: false });
  renderPanel(ScenarioParleyPanel, true);
  room({ manager: true });
  fireEvent.click(
    await screen.findByRole('button', { name: /Supplier negotiation/ })
  );
  expect(screen.queryByRole('button', { name: t.lock_and_present })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: t.present }));
  expect(sent().at(-1)).toEqual({
    kind: 'parley.present',
    scenario: publicScenario,
  });
});

it.each([
  [401, t.load_failed, true],
  [403, t.scenarios_unavailable, false],
])(
  'maps a %i scenario list refusal to its own message',
  async (status, text, retry) => {
    api.scenarios.mockRejectedValue(new InternalApiError('refused', status));
    renderPanel(ScenarioParleyPanel, true);
    room({ manager: true });
    expect(await screen.findByText(text, {}, { timeout: 4000 })).toBeTruthy();
    expect(!!screen.queryByRole('button', { name: t.retry })).toBe(retry);
  }
);
