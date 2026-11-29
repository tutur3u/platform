// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { worldsSectionForPath, withWorldsLocale } from './paths.ts';
import { clickOn, pressKey, renderForTest } from './render-for-test.tsx';
import { WorldsFlagGate } from './WorldsFlagGate.tsx';
import { WorldsShell } from './WorldsShell.tsx';

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  document.documentElement.className = '';
});

function render(node: Parameters<typeof renderForTest>[0]) {
  const view = renderForTest(node);
  cleanup = view.unmount;
  return view.container;
}

describe('worlds paths', () => {
  it('resolves sections and keeps other query parameters', () => {
    expect(worldsSectionForPath('/worlds')).toBe('hub');
    expect(worldsSectionForPath('/worlds/labs/run/1')).toBe('labs');
    expect(worldsSectionForPath('/worlds/explorer')).toBe('hub');
    expect(withWorldsLocale('/worlds/explore?booth=b2', 'vi')).toBe(
      '/worlds/explore?booth=b2&lang=vi'
    );
  });
});

describe('WorldsShell', () => {
  it('marks the active tab and links every section with the locale', () => {
    const container = render(
      <WorldsShell locale="vi" activeSection="labs" preview workspaceName="">
        <p>content</p>
      </WorldsShell>
    );
    const tabs = [...container.querySelectorAll('a[data-section]')];
    expect(tabs.map((tab) => tab.getAttribute('href'))).toEqual([
      '/worlds?lang=vi',
      '/worlds/explore?lang=vi',
      '/worlds/mind?lang=vi',
      '/worlds/labs?lang=vi',
      '/worlds/studio?lang=vi',
    ]);
    expect(container.querySelector('[aria-current="page"]')?.textContent).toBe(
      'Labs'
    );
    expect(
      container.querySelector('[data-testid="worlds-preview-badge"]')
        ?.textContent
    ).toBe('Bản xem trước nội bộ');
    expect(container.textContent).toContain('Không gian cá nhân');
    expect(
      container.querySelector('a[hreflang="en"]')?.getAttribute('href')
    ).toBe('/worlds/labs?lang=en');
  });

  it('opens the mobile navigation and toggles the theme', () => {
    const container = render(
      <WorldsShell locale="en" activeSection="hub">
        <p>content</p>
      </WorldsShell>
    );
    expect(
      container.querySelector('[data-testid="worlds-preview-badge"]')
    ).toBeNull();
    const menu = container.querySelector('button[aria-expanded]');
    expect(menu?.getAttribute('aria-expanded')).toBe('false');
    clickOn(menu);
    expect(menu?.getAttribute('aria-expanded')).toBe('true');
    expect(menu?.getAttribute('aria-label')).toBe('Close navigation');

    clickOn(
      container.querySelector(
        'button[aria-label="Switch between light and dark theme"]'
      )
    );
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });
});

describe('WorldsShell keyboard access', () => {
  it.each([
    ['en', 'Skip to content'],
    ['vi', 'Chuyển đến nội dung'],
  ] as const)('starts the %s page with a skip link', (locale, label) => {
    const container = render(
      <WorldsShell locale={locale} activeSection="hub">
        <p>content</p>
      </WorldsShell>
    );
    const skip = container.querySelector('a');
    expect(skip?.textContent).toBe(label);
    expect(skip?.getAttribute('href')).toBe('#worlds-main');
    expect(container.querySelector('main')?.id).toBe('worlds-main');
    expect(container.querySelector('main')?.tabIndex).toBe(-1);
  });

  it('closes the menu on Escape and returns focus to its toggle', () => {
    const container = render(
      <WorldsShell locale="en" activeSection="hub">
        <p>content</p>
      </WorldsShell>
    );
    const menu = container.querySelector<HTMLButtonElement>(
      'button[aria-expanded]'
    );
    clickOn(menu);
    const link = container.querySelector<HTMLAnchorElement>('a[data-section]');
    link?.focus();
    pressKey(link as HTMLAnchorElement, 'Escape');
    expect(menu?.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(menu);
  });
});

describe('WorldsFlagGate', () => {
  it('renders the section when consolidation is enabled', () => {
    const container = render(
      <WorldsFlagGate locale="en" consolidationEnabled>
        <p>section</p>
      </WorldsFlagGate>
    );
    expect(container.textContent).toBe('section');
  });

  it('shows the staff preview card instead of the section', () => {
    const container = render(
      <WorldsFlagGate locale="vi" consolidationEnabled={false}>
        <p>section</p>
      </WorldsFlagGate>
    );
    expect(container.textContent).not.toContain('section');
    const gate = container.querySelector('[data-testid="worlds-flag-gate"]');
    expect(gate?.querySelector('h1')?.textContent).toBe('Bản xem trước nội bộ');
    const links = [...(gate?.querySelectorAll('a') ?? [])].map((link) => [
      link.textContent,
      link.getAttribute('href'),
    ]);
    expect(links).toEqual([
      ['Mở hội trường EduFest', '/worlds/explore?lang=vi'],
      ['Trang chủ', '/'],
    ]);
  });
});
