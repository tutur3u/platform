// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { Component, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { lazyChunk } from './chunk-retry';

afterEach(cleanup);

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <button onClick={() => this.setState({ failed: false })} type="button">
        Retry
      </button>
    );
  }
}

function renderRoom(load: () => Promise<{ default: () => ReactNode }>) {
  const Room = lazyChunk(load, <p>Loading</p>);
  render(
    <Boundary>
      <Room />
    </Boundary>
  );
}

it('shows the error boundary for a failed chunk without loading it again', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const load = vi.fn().mockRejectedValue(new Error('render bug'));
  renderRoom(load);
  expect(await screen.findByRole('button', { name: 'Retry' })).toBeTruthy();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(1);
});

it('loads the chunk again when the error boundary retries', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const load = vi
    .fn()
    .mockRejectedValueOnce(new Error('render bug'))
    .mockResolvedValue({ default: () => <p>Room ready</p> });
  renderRoom(load);
  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect(load).toHaveBeenCalledTimes(1);
  await act(async () => retry.click());
  expect(await screen.findByText('Room ready')).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(2);
});
