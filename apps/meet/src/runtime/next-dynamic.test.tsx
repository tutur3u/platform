// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { Component, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import dynamic from './next-dynamic';

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? <p>failed</p> : this.props.children;
  }
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('loads a chunk again on remount after a failed load', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const loader = vi
    .fn<() => Promise<{ default: () => ReactNode }>>()
    .mockRejectedValueOnce(
      new TypeError('Failed to fetch dynamically imported module')
    )
    .mockResolvedValue({ default: () => <p>loaded</p> });
  const Deferred = dynamic(loader);

  const first = render(
    <Boundary>
      <Deferred />
    </Boundary>
  );
  expect(await screen.findByText('failed')).toBeTruthy();
  first.unmount();

  render(
    <Boundary>
      <Deferred />
    </Boundary>
  );
  expect(await screen.findByText('loaded')).toBeTruthy();
  expect(loader).toHaveBeenCalledTimes(2);
});
