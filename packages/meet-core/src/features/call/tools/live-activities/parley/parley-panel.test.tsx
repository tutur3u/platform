// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  ANA,
  closeRoom,
  lastRequestId,
  renderPanel,
  room,
  SELF,
  SELF_OTHER_DEVICE,
  sent,
  strings,
} from '../activity-test-kit';

const scenarios = vi.hoisted(() => ({
  query: {
    isPending: false,
    isError: false,
    data: { scenarios: [] as unknown[] },
    refetch: () => {},
  },
}));

vi.mock('../panel-frame', () => ({
  LiveActivityPanelFrame: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock('./use-parley-scenarios', () => ({
  useParleyScenarios: () => scenarios.query,
}));

import { ParleyPanel } from './parley-panel';

const t = strings.parley;
const SCENARIO_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const scenario = {
  title: 'Supplier negotiation',
  category: 'Negotiation',
  briefing: 'Agree on a delivery date.',
  roles: [
    { name: 'Buyer', controller: 'human' as const },
    { name: 'Seller', controller: 'human' as const },
    { name: 'Supplier lead', controller: 'ai' as const },
  ],
};

afterEach(() => {
  cleanup();
  closeRoom();
});

it('lets a host search published scenarios and present only public fields', () => {
  scenarios.query.data = {
    scenarios: [
      {
        id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        ...scenario,
        // Anything the server added stays out of the room.
        instructions: 'private',
      },
      {
        id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
        title: 'Difficult feedback',
        category: 'Coaching',
        briefing: '',
        roles: [],
      },
    ],
  };
  renderPanel(ParleyPanel, true);
  fireEvent.change(screen.getByLabelText(t.search), {
    target: { value: 'negoti' },
  });
  expect(screen.queryByText('Difficult feedback')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Supplier negotiation/ }));
  expect(screen.getByText(scenario.briefing)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t.present }));
  expect(sent()).toEqual([{ kind: 'parley.present', scenario }]);
});

it('tells a participant to wait while no scenario is presented', () => {
  renderPanel(ParleyPanel, false);
  expect(screen.getByText(t.empty_participant)).toBeTruthy();
  expect(screen.queryByText('Host-provided scenario')).toBeNull();
  expect(screen.queryByLabelText(t.search)).toBeNull();
});

it('lets a participant take, switch and leave a human role', () => {
  renderPanel(ParleyPanel, false);
  room({
    snapshot: {
      parley: {
        scenario,
        scenarioId: SCENARIO_ID,
        claims: [{ participantId: ANA, role: 'Seller' }],
      },
    },
  });
  expect(screen.getByText(scenario.briefing)).toBeTruthy();
  expect(screen.getByText('Host-provided scenario')).toBeTruthy();
  expect(screen.getByText('Ana')).toBeTruthy();
  // Taken and AI roles offer nothing to take.
  expect(
    screen.queryByRole('button', { name: 'Take the role Seller' })
  ).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Take the role Supplier lead' })
  ).toBeNull();
  expect(screen.queryByRole('button', { name: t.end })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Take the role Buyer' }));
  room({
    snapshot: {
      parley: {
        scenario,
        scenarioId: SCENARIO_ID,
        claims: [
          { participantId: ANA, role: 'Seller' },
          { participantId: SELF, role: 'Buyer' },
        ],
      },
    },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Leave the role Buyer' }));
  expect(sent()).toEqual([
    { kind: 'parley.claim', scenarioId: SCENARIO_ID, role: 'Buyer' },
    { kind: 'parley.claim', scenarioId: SCENARIO_ID, role: null },
  ]);
});

it('treats a role taken on another device as this person’s own', () => {
  renderPanel(ParleyPanel, false);
  room({
    snapshot: {
      parley: {
        scenario,
        scenarioId: SCENARIO_ID,
        claims: [{ participantId: SELF_OTHER_DEVICE, role: 'Buyer' }],
      },
    },
  });
  expect(screen.getByText(strings.you)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Leave the role Buyer' }));
  expect(sent()).toEqual([
    { kind: 'parley.claim', scenarioId: SCENARIO_ID, role: null },
  ]);
});

it('lets a host end the scenario and shows a taken-role refusal', () => {
  renderPanel(ParleyPanel, true);
  const store = room({
    manager: true,
    snapshot: {
      parley: { scenario, scenarioId: SCENARIO_ID, claims: [] },
    },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Take the role Buyer' }));
  act(() =>
    store.receive({
      type: 'error',
      error: 'activity_parley_role_taken',
      requestId: lastRequestId(),
    })
  );
  expect(screen.getByText(strings.errors.parley_role_taken)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t.end }));
  expect(sent()).toEqual([
    { kind: 'parley.claim', scenarioId: SCENARIO_ID, role: 'Buyer' },
    { kind: 'parley.present', scenario: null, scenarioId: SCENARIO_ID },
  ]);
});
