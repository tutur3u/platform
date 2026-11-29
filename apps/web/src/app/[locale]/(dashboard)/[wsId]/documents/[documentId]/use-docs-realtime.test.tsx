// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { Y } from '@tuturuuu/realtime/documents';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useDocsRealtime } from './use-docs-realtime';

const join = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/internal-api', () => ({
  InternalApiError: class extends Error {},
  joinWorkspaceDocumentRoom: join,
}));

class Socket extends EventTarget {
  static OPEN = 1;
  static instances: Socket[] = [];
  readyState = 0;

  constructor() {
    super();
    Socket.instances.push(this);
  }

  open() {
    this.readyState = Socket.OPEN;
    this.dispatchEvent(new Event('open'));
  }

  snapshot() {
    const doc = new Y.Doc();
    const data = JSON.stringify({
      type: 'broadcast',
      event: 'docs-snapshot',
      payload: {
        update: Array.from(Y.encodeStateAsUpdate(doc)),
        cursor: 0,
        published: 0,
      },
    });
    doc.destroy();
    this.dispatchEvent(new MessageEvent('message', { data }));
  }

  close(code = 1000) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.dispatchEvent(new CloseEvent('close', { code }));
  }
}

const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', Socket);
  Socket.instances = [];
  join.mockReset().mockResolvedValue({
    token: 'fixture-ticket',
    endpoint: 'wss://worker.example/socket',
    epoch: 'fixture-epoch',
    actor: 'fixture-actor',
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('opens no room while disabled and cleans up the editor room when disabled again', async () => {
  const { result, rerender } = renderHook(
    (enabled) => useDocsRealtime(enabled, 'workspace', 'document'),
    { initialProps: false }
  );

  await tick(60_000);
  expect(result.current).toBeNull();
  expect(join).not.toHaveBeenCalled();
  expect(Socket.instances).toHaveLength(0);

  rerender(true);
  await tick(0);
  expect(join).toHaveBeenCalledExactlyOnceWith(
    'workspace',
    'document',
    undefined
  );
  expect(Socket.instances).toHaveLength(1);
  const socket = Socket.instances[0]!;
  await act(async () => {
    socket.open();
    socket.snapshot();
  });
  expect(result.current).toMatchObject({ loaded: true, status: 'published' });

  rerender(false);
  expect(result.current).toBeNull();
  expect(socket.readyState).toBe(3);
  await tick(60_000);
  expect(join).toHaveBeenCalledOnce();
});

it('backs off for four reconnects across successful opens and then stops', async () => {
  const { result } = renderHook(() =>
    useDocsRealtime(true, 'workspace', 'document')
  );
  await tick(0);
  for (const [index, delay] of [500, 1000, 2000, 4000].entries()) {
    const socket = Socket.instances[index]!;
    await act(async () => {
      socket.open();
      socket.snapshot();
    });
    expect(result.current?.status).toBe('published');
    act(() => socket.close(1006));
    expect(result.current?.status).toBe('offline');

    await tick(delay - 1);
    expect(join).toHaveBeenCalledTimes(index + 1);
    await tick(1);
    expect(join).toHaveBeenCalledTimes(index + 2);
  }

  const last = Socket.instances[4]!;
  await act(async () => {
    last.open();
    last.snapshot();
  });
  act(() => last.close(1006));
  expect(result.current?.status).toBe('unavailable');
  await tick(120_000);
  expect(join).toHaveBeenCalledTimes(5);
  expect(Socket.instances).toHaveLength(5);
});

it.each([1008, 1009])(
  'stops retrying after a terminal close (%s)',
  async (code) => {
    const { result } = renderHook(() =>
      useDocsRealtime(true, 'workspace', 'document')
    );
    await tick(0);
    const socket = Socket.instances[0]!;
    await act(async () => {
      socket.open();
      socket.snapshot();
    });
    act(() => socket.close(code));

    expect(result.current?.status).toBe('unavailable');
    await tick(120_000);
    expect(join).toHaveBeenCalledOnce();
  }
);

it('cancels the handshake deadline when disabled before the socket opens', async () => {
  const { rerender, result } = renderHook(
    (enabled) => useDocsRealtime(enabled, 'workspace', 'document'),
    { initialProps: true }
  );
  await tick(0);
  const socket = Socket.instances[0]!;
  expect(socket.readyState).toBe(0);

  rerender(false);

  expect(result.current).toBeNull();
  expect(socket.readyState).toBe(3);
  expect(vi.getTimerCount()).toBe(0);
});
