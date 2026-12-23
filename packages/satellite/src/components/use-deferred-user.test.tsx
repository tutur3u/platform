import { act, cleanup, render } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { SatelliteCurrentUserRead } from '../auth-request';
import { useDeferredUser } from './use-deferred-user';

function Name(props: {
  read: Promise<SatelliteCurrentUserRead>;
  actorId?: string;
}) {
  const { user, pending } = useDeferredUser(
    props.read,
    props.actorId ?? 'actor'
  );
  return <p>{pending ? 'placeholder' : (user?.display_name ?? 'nobody')}</p>;
}

const saved = (display_name: string, id = 'actor') =>
  Promise.resolve({ user: { id, display_name }, profileRead: true });
const later = () => Promise.withResolvers<SatelliteCurrentUserRead>();

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('hydrates the placeholder without a mismatch, then shows the name', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const container = document.createElement('div');
  container.innerHTML = renderToString(<Name read={saved('Ada')} />);
  expect(container.textContent).toBe('placeholder');
  const root = await act(async () =>
    hydrateRoot(container, <Name read={saved('Ada')} />)
  );
  expect(container.textContent).toBe('Ada');
  expect(errors).not.toHaveBeenCalled();
  act(() => root.unmount());
});

it('keeps the name through the next page of the same actor', async () => {
  const view = render(<Name read={saved('Ada')} />);
  await act(async () => {});
  const next = later();
  view.rerender(<Name read={next.promise} />);
  expect(view.container.textContent).toBe('Ada');
  await act(async () =>
    next.resolve({
      user: { id: 'actor', display_name: 'Ada L' },
      profileRead: true,
    })
  );
  expect(view.container.textContent).toBe('Ada L');
});

it('never shows one actor the name of another', async () => {
  const slow = later();
  const view = render(<Name read={saved('Ada')} />);
  await act(async () => {});
  view.rerender(<Name read={slow.promise} />);
  view.rerender(<Name actorId="second" read={later().promise} />);
  expect(view.container.textContent).toBe('placeholder');
  await act(async () =>
    slow.resolve({
      user: { id: 'actor', display_name: 'Late Ada' },
      profileRead: true,
    })
  );
  expect(view.container.textContent).toBe('placeholder');
});

it('ends the placeholder when the read is lost', async () => {
  const view = render(<Name read={Promise.reject(new Error('cut off'))} />);
  await act(async () => {});
  expect(view.container.textContent).toBe('nobody');
});
