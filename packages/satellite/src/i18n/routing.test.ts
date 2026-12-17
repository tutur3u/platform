import { expect, it, vi } from 'vitest';

vi.mock('next-intl/navigation', () => ({ createNavigation: () => ({}) }));

import { routing } from './routing';

it('sends no Link header built from X-Forwarded-Host', () => {
  expect(routing.alternateLinks).toBe(false);
});

it('keeps the locale out of satellite URLs', () => {
  expect(routing.localePrefix).toBe('never');
});
