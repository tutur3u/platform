// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { worldsSectionForPath, withWorldsLocale } from './paths.ts';
import { clickOn, pressKey, renderForTest } from './render-for-test.tsx';
import { WorldsFlagGate } from './WorldsFlagGate.tsx';
import { WorldsShell } from './WorldsShell.tsx';

const worldsCss = readFileSync(resolve(__dirname, '../../worlds.css'), 'utf8');
const rootRouteSource = readFileSync(
  resolve(__dirname, '../../routes/__root.tsx'),
  'utf8'
);
const root = document.documentElement;

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  document.head.replaceChildren();
  root.className = '';
  root.removeAttribute('data-desktop-shell');
});

function render(node: Parameters<typeof renderForTest>[0]) {
  const view = renderForTest(node);
  cleanup = view.unmount;
  return view.container;
}

/** Shown means that no rule of the stylesheet hides it or a parent. */
function shown(element: Element | null): boolean {
  if (!element) throw new Error('The shell did not render this part');
  for (let at: Element | null = element; at; at = at.parentElement) {
    if (getComputedStyle(at).display === 'none') return false;
  }
  return true;
}

function applyWorldsStylesheet(): HTMLStyleElement {
  const style = document.createElement('style');
  style.textContent = worldsCss.replace(/^@import\s+[^;]+;\s*/gm, '');
  document.head.replaceChildren(style);
  return style;
}

function collectStyleRules(rules: CSSRuleList): CSSStyleRule[] {
  const collected: CSSStyleRule[] = [];
  for (const rule of Array.from(rules)) {
    if ('selectorText' in rule && 'style' in rule) {
      collected.push(rule as CSSStyleRule);
    }
    if ('cssRules' in rule && rule.cssRules) {
      collected.push(...collectStyleRules(rule.cssRules as CSSRuleList));
    }
  }
  return collected;
}

describe('worlds paths', () => {
  it('resolves sections and keeps other query parameters', () => {
    expect(worldsSectionForPath('/worlds')).toBe('hub');
    expect(worldsSectionForPath('/worlds/labs/run/1')).toBe('labs');
    expect(worldsSectionForPath('/worlds/explorer')).toBe('hub');
    expect(withWorldsLocale('/worlds/explore?booth=b2', 'vi')).toBe(
      '/worlds/explore?booth=b2&lang=vi'
    );
    // After the skip link the current URL carries its fragment.
    expect(
      withWorldsLocale('/worlds/explore?lang=en&booth=5#worlds-main', 'vi')
    ).toBe('/worlds/explore?lang=vi&booth=5');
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

describe('WorldsShell desktop shell', () => {
  function renderFullShell() {
    return render(
      <WorldsShell
        locale="en"
        activeSection="labs"
        preview
        workspaceName="Tuturuuu"
      >
        <p>content</p>
      </WorldsShell>
    );
  }

  function nonBrandParts(container: HTMLElement): Element[] {
    const sections = [...container.querySelectorAll('a[data-section]')];
    expect(sections).toHaveLength(5);
    const parts: Array<Element | null> = [
      container.querySelector('a[href="#worlds-main"]'),
      container.querySelector('[data-testid="worlds-preview-badge"]'),
      container.querySelector('nav[aria-label="Worlds sections"]'),
      container.querySelector('button[aria-expanded]'),
      container.querySelector('[title="Workspace"]'),
      container.querySelector('a[hreflang="en"]'),
      container.querySelector('a[hreflang="vi"]'),
      container.querySelector(
        'button[aria-label="Switch between light and dark theme"]'
      ),
      ...sections,
    ];
    return parts.map((part) => {
      if (!part) throw new Error('Expected shell part to render');
      return part;
    });
  }

  it('marks only the brand link and keeps Overview in section nav', () => {
    const container = renderFullShell();
    const header = container.querySelector(
      'header[data-slot="worlds-top-bar"]'
    );
    expect(header).not.toBeNull();

    const brands = [...container.querySelectorAll('[data-shell-brand]')];
    expect(brands).toHaveLength(1);
    const brand = brands[0];
    expect(brand?.tagName).toBe('A');
    expect(brand?.textContent).toBe('Worlds');
    expect(brand?.getAttribute('href')).toBe('/worlds?lang=en');
    expect(brand?.querySelector('svg[data-icon="compass"]')).not.toBeNull();

    const hubLink = container.querySelector('a[data-section="hub"]');
    expect(hubLink?.getAttribute('href')).toBe('/worlds?lang=en');
    expect(hubLink?.textContent).toBe('Overview');

    for (const part of nonBrandParts(container)) {
      expect(part.hasAttribute('data-shell-brand')).toBe(false);
      expect(part.closest('[data-shell-brand]')).toBeNull();
    }
  });

  it('scopes desktop-shell rules to data-desktop-shell~="apps"', () => {
    expect(worldsCss).toContain('@import "@tuturuuu/ui/globals.css";');
    expect(rootRouteSource).toContain(
      "import styles from '../worlds.css?url';"
    );

    const style = applyWorldsStylesheet();
    const sheet = style.sheet;
    if (!sheet) {
      throw new Error('Expected worlds.css to parse into a stylesheet');
    }
    const rules = collectStyleRules(sheet.cssRules);
    const desktopRules = rules.filter((rule) => {
      const selector = rule.selectorText;
      return (
        rule.style.display === 'none' ||
        selector.includes('data-shell-brand') ||
        selector.includes('data-desktop-shell') ||
        selector.includes('worlds-top-bar')
      );
    });

    expect(desktopRules.length).toBeGreaterThan(0);
    for (const rule of desktopRules) {
      for (const rawSelector of rule.selectorText.split(',')) {
        const selector = rawSelector.replace(/\s+/g, ' ').trim();
        expect(selector).toMatch(/^:root\[data-desktop-shell~="apps"\]\s+/);
      }
    }
  });

  it.each([null, '', 'titlebar', 'apps-later'])(
    'leaves the brand link visible when the desktop app draws %j',
    (drawn) => {
      applyWorldsStylesheet();
      if (drawn !== null) root.setAttribute('data-desktop-shell', drawn);
      const container = renderFullShell();
      const brand = container.querySelector('[data-shell-brand]');
      const icon = brand?.querySelector('svg[data-icon="compass"]') ?? null;

      expect(shown(brand)).toBe(true);
      expect(shown(icon)).toBe(true);
      for (const part of nonBrandParts(container)) {
        expect(shown(part)).toBe(true);
      }
    }
  );

  it.each(['apps', 'titlebar apps'])(
    'hides only the brand link when the desktop app draws %j',
    (drawn) => {
      applyWorldsStylesheet();
      root.setAttribute('data-desktop-shell', drawn);
      const container = renderFullShell();
      const brand = container.querySelector('[data-shell-brand]');
      const icon = brand?.querySelector('svg[data-icon="compass"]') ?? null;

      expect(shown(brand)).toBe(false);
      expect(shown(icon)).toBe(false);
      for (const part of nonBrandParts(container)) {
        expect(shown(part)).toBe(true);
      }
    }
  );

  it('does not hide data-shell-brand outside the Worlds top bar', () => {
    applyWorldsStylesheet();
    root.setAttribute('data-desktop-shell', 'apps');
    const container = render(
      <a data-shell-brand="" href="/worlds">
        Worlds
      </a>
    );
    expect(shown(container.querySelector('[data-shell-brand]'))).toBe(true);
  });
});
