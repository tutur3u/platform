import { cleanup, render, screen } from '@testing-library/react';
import { withNuqsTestingAdapter } from 'nuqs/adapters/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import UserNavClient from './user-nav-client';

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
// The menu stays closed here, so its items never render.
vi.mock('./app-guide-overlay', () => ({ AppGuideOverlay: () => null }));
vi.mock('./language-wrapper', () => ({ LanguageWrapper: () => null }));
vi.mock('./system-language-wrapper', () => ({
  SystemLanguageWrapper: () => null,
}));

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('holds the place of the name, then shows it in the same button', () => {
  const view = render(<UserNavClient locale="en" user={null} loading />, {
    wrapper: withNuqsTestingAdapter(),
  });
  const trigger = screen.getByRole('button', { name: 'common.loading' });
  expect(trigger.getAttribute('aria-busy')).toBe('true');
  expect(trigger.hasAttribute('disabled')).toBe(true);
  expect(trigger.textContent).not.toContain('common.unnamed');
  expect(trigger.querySelectorAll('[data-slot="skeleton-line"]')).toHaveLength(
    2
  );

  view.rerender(
    <UserNavClient locale="en" user={{ id: 'actor', display_name: 'Ada' }} />
  );
  expect(trigger.isConnected).toBe(true);
  expect(trigger.hasAttribute('disabled')).toBe(false);
  expect(trigger.textContent).toContain('Ada');
  expect(trigger.querySelector('[data-slot="skeleton-line"]')).toBeNull();
});
