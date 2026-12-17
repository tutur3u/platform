// @vitest-environment jsdom
import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type BridgePageData, createBridgePageRoute } from './page-route';
import { SESSION_RELOAD_STORAGE_KEY } from './session-expired';
import { BridgeSessionNotice } from './session-notice';
import { createBridgeStatusComponents } from './status-route';

// Requirement (Iris, 17 Dec 2026): never reload by itself while a page may
// hold unsaved input; reload through sign-in only when entering a page, e.g.
// right after a proven save navigates to the new invoice.

const sessionEnded = { error: 'Unauthorized', __tuturuuuSessionExpired: true };

function page(content: React.ReactNode): BridgePageData {
  return {
    pattern: '/$',
    head: { meta: [], links: [] },
    html: {},
    body: {},
    content,
  };
}

function mount(load: (href: string) => Promise<unknown>) {
  const { BridgeError, BridgeNotFound } = createBridgeStatusComponents({
    appName: 'Finance',
  });
  const root = createRootRoute({
    component: Outlet,
    errorComponent: BridgeError,
    notFoundComponent: BridgeNotFound,
  });
  const pageRoute = createRoute({
    getParentRoute: () => root,
    path: '$',
    ...createBridgePageRoute({
      load: load as (href: string) => Promise<BridgePageData | null>,
    }),
  });
  const router = createRouter({
    routeTree: root.addChildren([pageRoute]),
    history: createBrowserHistory(),
  });
  render(
    <>
      <RouterProvider router={router} />
      <BridgeSessionNotice />
    </>
  );
  return router;
}

const reloadClaims: string[] = [];
beforeEach(() => {
  window.history.replaceState(null, '', '/invoices/new');
  window.sessionStorage.clear();
  reloadClaims.length = 0;
  const setItem = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
    this: Storage,
    key: string,
    value: string
  ) {
    // Where the tab is when the bridge decides to reload it.
    if (key === SESSION_RELOAD_STORAGE_KEY)
      reloadClaims.push(window.location.pathname);
    return setItem.call(this, key, value);
  });
  // jsdom cannot navigate; the decision is what is under test.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('bridge page route and an ended sign-in session', () => {
  it('keeps the page on screen, with what was typed, when a revalidation meets it', async () => {
    let ended = false;
    const router = mount(async () =>
      ended
        ? sessionEnded
        : page(<input aria-label="Invoice note" defaultValue="" />)
    );
    const input = await screen.findByLabelText('Invoice note');
    fireEvent.change(input, { target: { value: 'typed, not saved' } });

    ended = true;
    await act(() => router.invalidate());

    expect(screen.getByLabelText('Invoice note')).toBe(input);
    expect(input).toHaveProperty('value', 'typed, not saved');
    expect(document.querySelector('[data-status-page]')).toBeNull();
    expect(
      await screen.findByRole('button', { name: 'Sign in again' })
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeTruthy();
    expect(reloadClaims).toEqual([]);

    // A form that mirrors a field into the URL stays the same page.
    await act(() =>
      router.navigate({ to: '/invoices/new', search: { user_id: 'u-2' } })
    );
    expect(screen.getByLabelText('Invoice note')).toBe(input);
    expect(input).toHaveProperty('value', 'typed, not saved');
    expect(reloadClaims).toEqual([]);
  });

  it('keeps a page whose data the client loader never recorded (server-rendered)', async () => {
    // Like a server-rendered first page, a preloaded page renders data that
    // no client page load produced. Typing there, then a revalidation that
    // meets an ended session, must still keep the page and the input.
    window.history.replaceState(null, '', '/');
    let ended = false;
    const router = mount(async (href) =>
      ended
        ? sessionEnded
        : href.startsWith('/invoices/new')
          ? page(<input aria-label="Invoice note" defaultValue="" />)
          : page(<p>Home</p>)
    );
    await screen.findByText('Home');
    await act(() =>
      router.preloadRoute({ to: '/$', params: { _splat: 'invoices/new' } })
    );
    await act(() => router.navigate({ to: '/invoices/new' }));
    const input = await screen.findByLabelText('Invoice note');
    fireEvent.change(input, { target: { value: 'typed, not saved' } });

    ended = true;
    await act(() => router.invalidate());

    expect(screen.getByLabelText('Invoice note')).toBe(input);
    expect(input).toHaveProperty('value', 'typed, not saved');
    expect(document.querySelector('[data-status-page]')).toBeNull();
    expect(reloadClaims).toEqual([]);
  });

  it('reloads once at the page being entered, e.g. the invoice just saved', async () => {
    const router = mount(async (href) =>
      href.startsWith('/invoices/saved-invoice')
        ? sessionEnded
        : page(<p>New invoice form</p>)
    );
    await screen.findByText('New invoice form');

    await act(() => router.navigate({ to: '/invoices/saved-invoice' }));

    await waitFor(() =>
      expect(
        document.querySelector('[data-status-page="session-expired"]')
      ).not.toBeNull()
    );
    expect(document.querySelector('[data-status-page="error"]')).toBeNull();
    // The reload targets the saved invoice's page, which confirms the save.
    expect(reloadClaims).toEqual(['/invoices/saved-invoice']);
  });

  it('does not reload a second time inside the guard window', async () => {
    window.sessionStorage.setItem(
      SESSION_RELOAD_STORAGE_KEY,
      String(Date.now())
    );
    reloadClaims.length = 0;
    const router = mount(async (href) =>
      href.startsWith('/invoices/saved-invoice')
        ? sessionEnded
        : page(<p>New invoice form</p>)
    );
    await screen.findByText('New invoice form');
    await act(() => router.navigate({ to: '/invoices/saved-invoice' }));
    await waitFor(() =>
      expect(
        document.querySelector('[data-status-page="session-expired"]')
      ).not.toBeNull()
    );
    expect(reloadClaims).toEqual([]);
  });
});
