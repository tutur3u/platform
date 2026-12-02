// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { MeetSignaling } from '../lib/signaling';
import { usePresencePublisher } from './use-presence-publisher';

const media = {
  audioEnabled: false,
  videoEnabled: false,
  screenEnabled: false,
};

it('sends the open board claim again when focus returns to the board', () => {
  const send = vi.fn();
  const { result } = renderHook(() =>
    usePresencePublisher(
      { current: { send } as unknown as MeetSignaling },
      { current: media }
    )
  );
  const publish = result.current;
  publish({ activeBoardClaim: 'claim' });
  publish({ activeActivityId: 'document' });
  publish({ activeActivityId: 'board' });
  expect(send.mock.calls.map(([message]) => message)).toEqual([
    { type: 'presence.update', media, activeBoardClaim: 'claim' },
    { type: 'presence.update', media, activeActivityId: 'document' },
    {
      type: 'presence.update',
      media,
      activeActivityId: 'board',
      activeBoardClaim: 'claim',
    },
  ]);
  // Once the board closes, focusing the board view names no board.
  publish({ activeBoardClaim: null });
  publish({ activeActivityId: 'board' });
  expect(send.mock.lastCall?.[0]).toEqual({
    type: 'presence.update',
    media,
    activeActivityId: 'board',
  });
});
