// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { AnchorHTMLAttributes } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WikiPageTree } from './wiki-page-tree';

vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string) =>
    `${namespace}.${key}`,
}));

const PAGES = [
  { id: '1', path: 'guides', title: 'Guides', position: 1000, revision: 1 },
  {
    id: '2',
    path: 'guides/setup',
    title: 'Setup',
    position: 1000,
    revision: 1,
  },
  { id: '3', path: 'alpha', title: 'Alpha', position: 2000, revision: 1 },
];

afterEach(() => cleanup());

describe('WikiPageTree router-aware links', () => {
  it('renders custom linkComponent for tree entries and preserves unmodified vs modified clicks', () => {
    const onRouterClick = vi.fn();
    const onLinkClick = vi.fn();

    function FakeRouterLink({
      href,
      onClick,
      children,
      ...props
    }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
      return (
        <a
          {...props}
          data-router-link="true"
          href={href}
          onClick={(event) => {
            onClick?.(event);
            if (
              !event.defaultPrevented &&
              event.button === 0 &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.shiftKey &&
              !event.altKey
            ) {
              event.preventDefault();
              onRouterClick(href);
            }
          }}
        >
          {children}
        </a>
      );
    }

    render(
      <WikiPageTree
        activePath="guides"
        hrefBase="/wiki/ws-1/handbook"
        linkComponent={FakeRouterLink}
        onLinkClick={onLinkClick}
        pages={PAGES}
        readOnly
      />
    );

    const alphaLink = screen.getByRole('link', { name: 'Alpha' });
    expect(alphaLink.getAttribute('data-router-link')).toBe('true');
    expect(alphaLink.getAttribute('href')).toBe('/wiki/ws-1/handbook/alpha');

    // Plain left-click triggers SPA navigation and onLinkClick
    fireEvent.click(alphaLink, { button: 0 });
    expect(onRouterClick).toHaveBeenCalledWith('/wiki/ws-1/handbook/alpha');
    expect(onLinkClick).toHaveBeenCalledTimes(1);

    // Modified clicks (Cmd, Ctrl, Shift, Alt, middle-click) must NOT trigger onLinkClick or router
    onRouterClick.mockClear();
    onLinkClick.mockClear();
    fireEvent.click(alphaLink, { button: 0, metaKey: true });
    fireEvent.click(alphaLink, { button: 0, ctrlKey: true });
    fireEvent.click(alphaLink, { button: 0, shiftKey: true });
    fireEvent.click(alphaLink, { button: 0, altKey: true });
    fireEvent.click(alphaLink, { button: 1 });
    expect(onRouterClick).not.toHaveBeenCalled();
    expect(onLinkClick).not.toHaveBeenCalled();
  });

  it('falls back to plain <a> when linkComponent is omitted (public /wiki/s and /wiki/p routes)', () => {
    render(
      <WikiPageTree
        activePath="alpha"
        hrefBase="/wiki/p/space-ref"
        pages={PAGES}
        readOnly
      />
    );

    const alphaLink = screen.getByRole('link', { name: 'Alpha' });
    expect(alphaLink.getAttribute('data-router-link')).toBeNull();
    expect(alphaLink.getAttribute('href')).toBe('/wiki/p/space-ref/alpha');
    expect(alphaLink.getAttribute('aria-current')).toBe('page');
  });
});
