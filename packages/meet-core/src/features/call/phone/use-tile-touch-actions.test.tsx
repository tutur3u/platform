// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ phone: false, ux: true }));
vi.mock('./use-phone-chrome', () => ({ usePhoneChrome: () => state.phone }));
vi.mock('../prejoin/use-meet-call-ux', () => ({
  useMeetCallUx: () => state.ux,
}));

import { useTileTouchActions } from './use-tile-touch-actions';

function stubHover(none: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: query === '(hover: none)' && none,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  });
}

afterEach(() => {
  state.phone = false;
  state.ux = true;
  Reflect.deleteProperty(window, 'matchMedia');
});

it('shows tile actions on tap for a phone turned landscape', () => {
  // 844px wide is past the phone layout, but the screen still has no hover.
  stubHover(true);
  expect(renderHook(() => useTileTouchActions()).result.current).toBe(true);
});

it('keeps hover actions on screens with a mouse', () => {
  stubHover(false);
  expect(renderHook(() => useTileTouchActions()).result.current).toBe(false);
  state.phone = true;
  expect(renderHook(() => useTileTouchActions()).result.current).toBe(true);
});

it('leaves the earlier call layout as it was', () => {
  stubHover(true);
  state.ux = false;
  expect(renderHook(() => useTileTouchActions()).result.current).toBe(false);
});
