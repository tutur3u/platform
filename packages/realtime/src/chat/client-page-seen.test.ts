import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatRealtimeSocket } from './client';

type Client = typeof import('./client');

/** The parts of a browser page that decide whether anyone has seen it. */
class FakePage extends EventTarget {
  visibilityState = 'hidden';

  turn(state: 'hidden' | 'visible') {
    this.visibilityState = state;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

let page: FakePage;

/** What the browser says about the time before the client loaded. */
function rememberVisibility(
  getEntriesByType: ((type: string) => { name: string }[]) | undefined
) {
  vi.stubGlobal('performance', { getEntriesByType, now: () => Date.now() });
}

/** Each page has its own copy of the client, as in a browser. */
async function loadClient(): Promise<Client> {
  vi.resetModules();
  return import('./client.js');
}

function open(client: Client) {
  const sockets: { close: ReturnType<typeof vi.fn>; url: string }[] = [];
  const onStatus = vi.fn();
  const getTicket = vi.fn(async () => ({
    enabled: true as const,
    expiresAt: new Date().toISOString(),
    ticket: 'signed.ticket',
    url: 'wss://chat-realtime.test/v1/connect',
  }));
  const connection = client.createChatRealtimeConnection({
    createSocket: (url) => {
      const socket = {
        addEventListener: vi.fn(),
        close: vi.fn(),
        readyState: 0,
        send: vi.fn(),
        url,
      };
      sockets.push(socket);
      return socket satisfies ChatRealtimeSocket;
    },
    getTicket,
    onFrame: vi.fn(),
    onResync: vi.fn(),
    onStatus,
  });
  return { connection, getTicket, onStatus, sockets };
}

beforeEach(() => {
  page = new FakePage();
  vi.stubGlobal('document', page);
  rememberVisibility(() => []);
});

afterEach(() => vi.unstubAllGlobals());

describe('a chat connection on a page', () => {
  it('asks for nothing until the page is first seen, then connects once', async () => {
    const h = open(await loadClient());
    h.connection.retry();
    page.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(h.getTicket).not.toHaveBeenCalled();
    expect(h.sockets).toHaveLength(0);
    expect(h.onStatus).not.toHaveBeenCalled();
    expect(h.connection.send({ on: true, t: 'typing' })).toBe(false);

    page.turn('visible');
    page.turn('hidden');
    page.turn('visible');
    await flush();
    expect(h.getTicket).toHaveBeenCalledTimes(1);
    expect(h.sockets).toHaveLength(1);
  });

  it('connects at once on a page that is visible from the start', async () => {
    page.visibilityState = 'visible';
    const h = open(await loadClient());
    expect(h.getTicket).toHaveBeenCalledTimes(1);
  });

  it('connects out of sight on a page that was seen before', async () => {
    const client = await loadClient();
    page.turn('visible');
    page.turn('hidden');
    expect(open(client).getTicket).toHaveBeenCalledTimes(1);
  });

  it('counts a page that was seen before the client loaded', async () => {
    rememberVisibility((type) =>
      type === 'visibility-state'
        ? [{ name: 'visible' }, { name: 'hidden' }]
        : []
    );
    expect(open(await loadClient()).getTicket).toHaveBeenCalledTimes(1);
  });

  it('waits where the browser keeps no record of visibility', async () => {
    rememberVisibility(undefined);
    expect(open(await loadClient()).getTicket).not.toHaveBeenCalled();
  });

  it('never connects when it is closed before the page is seen', async () => {
    const h = open(await loadClient());
    h.connection.close();
    page.turn('visible');
    await flush();
    expect(h.getTicket).not.toHaveBeenCalled();
    expect(h.connection.status).toBe('closed');
  });

  it('connects at once where there is no page', async () => {
    vi.stubGlobal('document', undefined);
    expect(open(await loadClient()).getTicket).toHaveBeenCalledTimes(1);
  });
});
