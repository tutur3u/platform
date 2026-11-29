// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
  clickOn,
  inputPlaceholders,
  pressKey,
  renderForTest,
  typeInto,
} from '../shell/render-for-test.tsx';
import type { WorldsRecentItem } from './hub-model.ts';
import { WorldsHubView } from './WorldsHubView.tsx';

const recent: WorldsRecentItem[] = [
  {
    id: 'hall',
    kind: 'world',
    title: 'Hội trường EduFest',
    href: '/worlds/explore',
    openedAt: '2026-11-28T09:00:00.000Z',
  },
  { id: 'map', kind: 'board', title: 'Launch map', href: '/worlds/mind/b1' },
  { id: 'farm', kind: 'simulation', title: 'Farm', href: '/worlds/labs/s1' },
];

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

function render(...args: Parameters<typeof WorldsHubView>) {
  const view = renderForTest(<WorldsHubView {...args[0]} />);
  cleanup = view.unmount;
  return view.container;
}

const destinations = (container: HTMLElement) =>
  [...container.querySelectorAll('[data-destination]')].map((card) =>
    card.getAttribute('data-destination')
  );

describe('WorldsHubView', () => {
  it('links the four destinations under /worlds with the locale', () => {
    const container = render({ locale: 'en' });
    expect(destinations(container)).toEqual([
      'explore',
      'mind',
      'labs',
      'studio',
    ]);
    const hrefs = [...container.querySelectorAll('[data-destination]')].map(
      (card) => card.getAttribute('href')
    );
    expect(hrefs).toEqual([
      '/worlds/explore?lang=en',
      '/worlds/mind?lang=en',
      '/worlds/labs?lang=en',
      '/worlds/studio?lang=en',
    ]);
    expect(container.textContent).toContain('Live');
  });

  it('gives every input a localized placeholder', () => {
    expect(inputPlaceholders(render({ locale: 'en' }))).toEqual([
      'Search worlds, boards and simulations',
    ]);
    cleanup?.();
    expect(inputPlaceholders(render({ locale: 'vi' }))).toEqual([
      'Tìm thế giới, bảng và mô phỏng',
    ]);
  });

  it('filters destinations and recent items without diacritics', () => {
    const container = render({ locale: 'vi', recentItems: recent });
    const input = container.querySelector('input') as HTMLInputElement;
    typeInto(input, 'hoi truong');
    expect(destinations(container)).toEqual(['explore']);
    expect(
      container.querySelectorAll('#hub-recent-title + ul li')
    ).toHaveLength(1);

    typeInto(input, 'zzz');
    expect(destinations(container)).toEqual([]);
    expect(container.textContent).toContain('Không có kết quả phù hợp.');

    // One message for an empty search, with no empty sections under it.
    expect(
      container.textContent?.split('Không có kết quả phù hợp.')
    ).toHaveLength(2);
    expect(container.querySelector('#hub-recent-title')).toBeNull();

    clickOn(container.querySelector('button[aria-label="Xóa tìm kiếm"]'));
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
    expect(destinations(container)).toHaveLength(4);
  });

  it('shows the empty recent state when nothing was opened', () => {
    const container = render({ locale: 'en' });
    expect(
      container.querySelector('[data-slot="empty"]')?.textContent
    ).toContain('Nothing opened yet');
  });

  it('moves focus through recent items with the keyboard', () => {
    const container = render({ locale: 'en', recentItems: recent });
    const links = [
      ...container.querySelectorAll<HTMLAnchorElement>(
        '#hub-recent-title + ul a'
      ),
    ];
    expect(links).toHaveLength(3);
    links[0]?.focus();
    pressKey(links[0] as HTMLAnchorElement, 'ArrowDown');
    expect(document.activeElement).toBe(links[1]);
    pressKey(links[1] as HTMLAnchorElement, 'End');
    expect(document.activeElement).toBe(links[2]);
    pressKey(links[2] as HTMLAnchorElement, 'Home');
    expect(document.activeElement).toBe(links[0]);
  });

  it('focuses the search with the slash shortcut', () => {
    const container = render({ locale: 'en' });
    pressKey(document.body, '/');
    expect(document.activeElement).toBe(container.querySelector('input'));
  });
});
