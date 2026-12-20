// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { announceSessionEnding } from '@tuturuuu/utils/session-events';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SESSION_EXPIRED_EVENT } from './session-expired';
import { BridgeDocument, createBridgePageRoute } from './page-route';

const router = {
  clearCache: vi.fn(),
  subscribe: () => () => {},
  invalidate: vi.fn(async () => {}),
};
const data = {
  pattern: '/[wsId]',
  pathname: '/alpha',
  content: <p>private page</p>,
  html: { lang: 'private-locale' },
  body: { className: 'private-body' },
  head: { meta: [{ title: 'private title' }], links: [] },
  generation: 0,
};

vi.mock('@tanstack/react-router', () => ({
  useRouter: () => router,
  useLoaderData: () => data,
  useMatches: () => [{ loaderData: data }],
  HeadContent: () => <title>private title</title>,
  Scripts: () => null,
}));
vi.mock('./status-route', () => ({ createBridgeStatusComponents: () => ({}) }));

class Channel extends EventTarget {
  static current: Channel;
  postMessage = vi.fn();
  constructor() {
    super();
    Channel.current = this;
  }
}
vi.stubGlobal('BroadcastChannel', Channel);
const route = createBridgePageRoute({ load: async () => data });
function show() {
  data.generation = Number(route.loaderDeps()[0]);
  render(<route.component />);
  expect(screen.getByText('private page')).toBeTruthy();
}
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('window lifetime', () => {
  it('sends one reset without sending page or session details', async () => {
    show();
    await act(async () => announceSessionEnding());
    expect(Channel.current.postMessage.mock.calls).toEqual([[null]]);
    expect(screen.queryByText('private page')).toBeNull();
  });

  it('receives a cross-tab reset without echoing it', async () => {
    show();
    const notice = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, notice, { once: true });
    await act(async () => {
      Channel.current.dispatchEvent(new MessageEvent('message'));
    });
    expect(screen.queryByText('private page')).toBeNull();
    expect(router.invalidate).toHaveBeenCalledOnce();
    expect(Channel.current.postMessage).not.toHaveBeenCalled();
    expect(notice).toHaveBeenCalledOnce();
  });

  it('gates a stale render even when the router still exposes the old match', async () => {
    show();
    await act(async () => {
      window.dispatchEvent(
        new PageTransitionEvent('pagehide', { persisted: true })
      );
    });
    expect(screen.queryByText('private page')).toBeNull();
    expect(route.head({ loaderData: data })).toEqual({});
  });

  it('removes stale document head, html and body attributes', () => {
    const document = () =>
      renderToStaticMarkup(<BridgeDocument>shell</BridgeDocument>);
    data.generation = Number(route.loaderDeps()[0]);
    expect(document()).toContain('private title');
    expect(document()).toContain('private-body');
    window.dispatchEvent(
      new PageTransitionEvent('pagehide', { persisted: true })
    );
    expect(document()).not.toContain('private');
  });

  it('still retires locally if broadcasting throws', async () => {
    show();
    Channel.current.postMessage.mockImplementationOnce(() => {
      throw new Error('blocked');
    });
    await act(async () => announceSessionEnding());
    expect(screen.queryByText('private page')).toBeNull();
  });
});
