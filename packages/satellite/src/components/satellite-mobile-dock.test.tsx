// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SatelliteMobileDock } from './satellite-mobile-dock';

vi.mock('next/navigation', () => ({
  useParams: () => ({ wsId: 'personal' }),
  usePathname: () => '/personal',
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('./apps-launcher', () => ({ AppsLauncherDialog: () => null }));

afterEach(cleanup);

// Without this mark the desktop app would show the apps twice (desktop-shell.css).
it('marks its dock as one that switches apps', () => {
  render(<SatelliteMobileDock currentApp="tasks" />);
  const dock = screen.getByRole('navigation', { hidden: true });
  expect(dock.hasAttribute('data-app-switcher')).toBe(true);
});
