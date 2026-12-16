// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@tuturuuu/internal-api', () => ({
  updateMeetNotesSharing: vi.fn(),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('../components/use-room-mira', () => ({
  useRoomMiraConsent: () => ({ data: { available: true, search: true } }),
}));

import { NotesSharingControl } from '../../meeting-ai/notes-sharing-control';
import { useMiraSearchChoice } from '../components/mira-search-toggle';
import { ScenarioRoomProvider } from './scenario-room-context';

const MEETING_ID = '00000000-0000-4000-8000-000000000001';

afterEach(cleanup);

function wrap(scenario: boolean) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <ScenarioRoomProvider
        scenarioRoom={scenario}
        scenarioSessionMode={scenario ? 'dedicated' : null}
      >
        {children}
      </ScenarioRoomProvider>
    </QueryClientProvider>
  );
}

it.each([
  ['offers no note sharing or Search in a scenario room', true],
  ['offers both in an ordinary room', false],
])('%s', (_case, scenario) => {
  render(<NotesSharingControl wsId="ws" meetingId={MEETING_ID} />, {
    wrapper: wrap(scenario),
  });
  expect(screen.queryAllByRole('switch')).toHaveLength(scenario ? 0 : 1);
  const search = renderHook(() => useMiraSearchChoice(MEETING_ID), {
    wrapper: wrap(scenario),
  });
  expect(search.result.current.available).toBe(!scenario);
});
