// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ ended: vi.fn((_props: unknown) => null) }));
vi.mock('./call-ended', () => ({ CallEnded: f.ended }));

import { INITIAL_CALL_STATE } from '../lib/call-state';
import { CallShellEnded } from './call-shell-ended';

afterEach(() => {
  cleanup();
  f.ended.mockClear();
});

it.each([
  ['nothing for a guest who pressed Leave', true, false],
  ['notes and the rating for anyone else', undefined, true],
])('reads %s after the call', (_name, guestLeft, reads) => {
  render(
    <CallShellEnded
      state={{ ...INITIAL_CALL_STATE, settings: { shareNotes: true } }}
      lifecycle="live"
      accountId="guest-1"
      canManage={false}
      canReadNotes
      canReadWorkspace={false}
      wsId="ws"
      meetingId="room"
      meetingName="Room"
      leaveHref="/"
      saving={false}
      guestLeft={guestLeft}
    />
  );
  expect(f.ended.mock.calls[0]?.[0]).toMatchObject({
    canReadNotes: reads,
    canRate: reads,
  });
});
