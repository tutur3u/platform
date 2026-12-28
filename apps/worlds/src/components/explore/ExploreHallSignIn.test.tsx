// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import type { RoomState } from '../../multiplayer/room-client.ts';
import {
  buttonNamed,
  clickOn,
  renderForTest,
  settle,
} from '../shell/render-for-test.tsx';
import { ExploreHallView } from './ExploreHallView.tsx';

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

it('requires a named click after return and again after disconnect', async () => {
  window.history.replaceState(
    null,
    '',
    '/worlds/explore#join=' + 'a'.repeat(32)
  );
  const connect = vi.fn(
    (notify: (state: RoomState) => void, _binding: string) => {
      notify({ status: 'unavailable' });
      return { leave: vi.fn(), dispose: vi.fn(), move: vi.fn() };
    }
  );
  const first = { label: 'a***@example.test', binding: 'a'.repeat(43) };
  const second = { label: 'b***@example.test', binding: 'b'.repeat(43) };
  const check = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json(first))
    .mockResolvedValueOnce(Response.json(second));
  vi.stubGlobal('fetch', check);
  const view = renderForTest(<ExploreHallView locale="en" connect={connect} />);
  const click = (name: string) => clickOn(buttonNamed(view.container, name));
  try {
    expect(check).not.toHaveBeenCalled();
    click('Check account');
    await settle();
    expect(view.container.querySelector('[role="alert"]')).toBeTruthy();
    for (const account of [first, second]) {
      click('Check account');
      await settle();
      expect(connect).toHaveBeenCalledTimes(account === first ? 0 : 1);
      click('Join as ' + account.label);
      expect(connect).toHaveBeenLastCalledWith(
        expect.any(Function),
        account.binding
      );
      expect(view.container.textContent).not.toContain(account.label);
    }
    expect(connect).toHaveBeenCalledTimes(2);
  } finally {
    view.unmount();
  }
});
