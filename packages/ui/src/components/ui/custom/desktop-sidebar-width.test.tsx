import '@testing-library/jest-dom';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Structure } from './structure';

const root = document.documentElement;
let id = 0;
let app: string;

beforeEach(() => {
  // Widths are remembered per app for as long as the page lives.
  id += 1;
  app = `app-${id}`;
  localStorage.clear();
  root.setAttribute('data-desktop-shell', 'apps');
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
  HTMLElement.prototype.setPointerCapture = vi.fn();
  // jsdom has no layout: the sidebar is as wide as the desktop width says.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      const width = this.style.getPropertyValue('--sidebar-desktop-width');
      const amount = Number.parseFloat(width) || 0;
      return { width: width.endsWith('rem') ? amount * 16 : amount } as DOMRect;
    }
  );
});
afterEach(() => {
  root.removeAttribute('data-desktop-shell');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function sidebar(props: Partial<Parameters<typeof Structure>[0]> = {}) {
  return (
    <Structure
      isCollapsed={false}
      setIsCollapsed={vi.fn()}
      sidebarContent={<span>Nav</span>}
      sidebarDesktop={{ id: app, width: '13rem' }}
      sidebarLabels={{ close: 'Close', open: 'Open', resize: 'Resize' }}
      {...props}
    >
      <span>Page</span>
    </Structure>
  );
}
const edge = () => screen.getByRole('separator', { name: 'Resize' });
const stored = () => localStorage.getItem(`desktop-sidebar-width:${app}`);
function width(name = '--sidebar-desktop-width') {
  const aside = document.querySelector<HTMLElement>('aside');
  const main = document.querySelector<HTMLElement>('main');
  // The page starts where the sidebar ends.
  expect(main?.style.getPropertyValue(name)).toBe(
    aside?.style.getPropertyValue(name)
  );
  return aside?.style.getPropertyValue(name);
}

it('leaves the website as it is, even with a width kept', () => {
  localStorage.setItem(`desktop-sidebar-width:${app}`, '300');
  root.removeAttribute('data-desktop-shell');
  render(sidebar());
  expect(screen.queryByRole('separator')).toBeNull();
  expect(width('--sidebar-expanded-width')).toBe('16rem');
});

it('starts at the app’s own desktop width, else at the usual one', () => {
  const { rerender } = render(sidebar());
  expect(width()).toBe('13rem');
  rerender(sidebar({ sidebarDesktop: { id: app } }));
  expect(width()).toBe('16rem');
});

it('follows the pointer and keeps the width for this app when let go', () => {
  const view = render(sidebar());
  fireEvent.pointerDown(edge(), { button: 0, clientX: 208, pointerId: 1 });
  fireEvent.pointerMove(edge(), { clientX: 258, pointerId: 1 });
  expect(width()).toBe('258px');
  expect(stored()).toBeNull();
  fireEvent.pointerUp(edge(), { pointerId: 1 });
  expect(stored()).toBe('258');
  fireEvent.pointerMove(edge(), { clientX: 400, pointerId: 1 });
  expect(width()).toBe('258px');

  view.unmount();
  const again = render(sidebar());
  expect(width()).toBe('258px');
  again.unmount();
  render(sidebar({ sidebarDesktop: { id: `${app}-other`, width: '13rem' } }));
  expect(width()).toBe('13rem');
});

it('keeps nothing after a click without a move', () => {
  render(sidebar());
  fireEvent.pointerDown(edge(), { button: 0, clientX: 208, pointerId: 1 });
  fireEvent.pointerUp(edge(), { pointerId: 1 });
  expect(stored()).toBeNull();
  expect(width()).toBe('13rem');
});

it('is moved with the keyboard, within its limits', () => {
  render(sidebar());
  const press = (key: string) => fireEvent.keyDown(edge(), { key });
  press('ArrowRight');
  expect(width()).toBe('224px');
  press('ArrowLeft');
  press('ArrowLeft');
  expect(width()).toBe('192px');
  press('ArrowLeft');
  expect(width()).toBe('192px');
  press('End');
  expect(width()).toBe('512px');
  press('ArrowRight');
  expect(width()).toBe('512px');
  press('Home');
  expect(stored()).toBe('192');
  press('Enter');
  expect(stored()).toBeNull();
  expect(width()).toBe('13rem');
});

it('goes back to the default with a double-click', () => {
  localStorage.setItem(`desktop-sidebar-width:${app}`, '300');
  render(sidebar());
  expect(width()).toBe('300px');
  fireEvent.doubleClick(edge());
  expect(width()).toBe('13rem');
  expect(stored()).toBeNull();
});

it('tells a screen reader the width that is shown, and the real limit', async () => {
  vi.stubGlobal('innerWidth', 800);
  render(sidebar());
  const says = (now: string) =>
    waitFor(() => expect(edge()).toHaveAttribute('aria-valuenow', now));
  await says('208');
  expect(edge()).toHaveAttribute('aria-valuemax', '400');
  fireEvent.pointerDown(edge(), { button: 0, clientX: 208, pointerId: 1 });
  fireEvent.pointerMove(edge(), { clientX: 258, pointerId: 1 });
  fireEvent.pointerUp(edge(), { pointerId: 1 });
  await says('258');
  fireEvent.doubleClick(edge());
  await says('208');
});

it('has no edge to drag when it is collapsed or opens over the page', () => {
  const { rerender } = render(sidebar({ isCollapsed: true }));
  expect(screen.queryByRole('separator')).toBeNull();
  rerender(sidebar({ overlayOnExpand: true }));
  expect(screen.queryByRole('separator')).toBeNull();
  rerender(sidebar({ sidebarDesktop: undefined }));
  expect(screen.queryByRole('separator')).toBeNull();
});

it.each(['wide', '-5', '99999'])(
  'does not trust a kept width of %s',
  (kept) => {
    localStorage.setItem(`desktop-sidebar-width:${app}`, kept);
    render(sidebar());
    expect(width()).toBe(kept === '99999' ? '512px' : '13rem');
  }
);

it('follows a width set in another window', () => {
  render(sidebar());
  localStorage.setItem(`desktop-sidebar-width:${app}`, '280');
  act(() => {
    window.dispatchEvent(
      new StorageEvent('storage', { key: `desktop-sidebar-width:${app}` })
    );
  });
  expect(width()).toBe('280px');
});

it('works for this page when storage is blocked', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  render(sidebar());
  fireEvent.keyDown(edge(), { key: 'End' });
  expect(width()).toBe('512px');
});
