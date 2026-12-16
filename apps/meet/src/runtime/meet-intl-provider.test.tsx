// @vitest-environment jsdom
import { act } from '@testing-library/react';
import { useMeetingTimeZone } from '@tuturuuu/meet-core/features/call/components/meeting-local-time';
import { useFormatter, useTimeZone } from 'next-intl';
import { type ComponentType, lazy, Suspense } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MeetIntlProvider, SERVER_TIME_ZONE } from './meet-intl-provider';

// 2026-12-17 01:30 UTC is 08:30 in Ho Chi Minh City.
const INSTANT = new Date('2026-12-17T01:30:00.000Z');
const BROWSER_ZONE = 'Asia/Ho_Chi_Minh';
const CLOCK = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const;

/** Every text each clock rendered, in order. */
let renders: Record<'provider' | 'viewer', string[]> = {
  provider: [],
  viewer: [],
};

/** The provider's configured zone, whatever the host's own zone is. */
function ProviderZone() {
  return <output>{useTimeZone() ?? 'none'}</output>;
}

/** A date in the provider's zone, as most Meet text formats it. */
function ProviderClock() {
  const text = useFormatter().dateTime(INSTANT, CLOCK);
  renders.provider.push(text);
  return <time>{text}</time>;
}

/** A date in the viewer's own zone, passed explicitly. */
function ViewerClock() {
  const timeZone = useMeetingTimeZone();
  const text = useFormatter().dateTime(INSTANT, { ...CLOCK, timeZone });
  renders.viewer.push(text);
  return <time>{text}</time>;
}

function Clocks() {
  return (
    <>
      <ProviderClock />
      <ViewerClock />
    </>
  );
}

const page = (View: ComponentType) => (
  <MeetIntlProvider locale="en" messages={{}}>
    <ProviderClock />
    {/* Every Meet route view is a lazy chunk in its own Suspense boundary. */}
    <Suspense fallback={null}>
      <View />
    </Suspense>
  </MeetIntlProvider>
);

let root: Root | undefined;
beforeEach(() => {
  renders = { provider: [], viewer: [] };
  const resolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions;
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(
    function (this: Intl.DateTimeFormat) {
      return { ...resolvedOptions.call(this), timeZone: BROWSER_ZONE };
    }
  );
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

it('configures UTC on the server and in the browser', () => {
  const tree = (
    <MeetIntlProvider locale="en" messages={{}}>
      <ProviderZone />
    </MeetIntlProvider>
  );
  const server = renderToString(tree);
  expect(server).toContain('>UTC<');
  const container = document.createElement('div');
  container.innerHTML = server;
  document.body.append(container);
  const recoverable = vi.fn();
  act(() => {
    root = hydrateRoot(container, tree, { onRecoverableError: recoverable });
  });
  expect(recoverable).not.toHaveBeenCalled();
  expect(container.textContent).toBe('UTC');
});

it('formats the same timestamp on the server and through hydration', async () => {
  expect(SERVER_TIME_ZONE).toBe('UTC');
  const server = renderToString(page(Clocks));
  // The server never guesses the viewer's zone, even for the viewer clock.
  expect(server.match(/01:30/gu)).toHaveLength(3);
  const container = document.createElement('div');
  container.innerHTML = server;
  document.body.append(container);
  renders = { provider: [], viewer: [] };

  // The route chunk arrives after the shell has hydrated and committed.
  let load: (view: { default: ComponentType }) => void = () => undefined;
  const View = lazy(
    () =>
      new Promise<{ default: ComponentType }>((resolve) => {
        load = resolve;
      })
  );
  const recoverable = vi.fn();
  act(() => {
    root = hydrateRoot(container, page(View), {
      onRecoverableError: recoverable,
    });
  });
  await act(async () => load({ default: Clocks }));

  // Hydration renders exactly the server's text, inside the late boundary too.
  expect(renders.viewer[0]).toBe('01:30');
  expect(renders.provider.every((text) => text === '01:30')).toBe(true);
  expect(recoverable).not.toHaveBeenCalled();
  // Then the viewer clock shows the viewer's own zone.
  expect(container.textContent).toBe('01:3001:3008:30');
});
