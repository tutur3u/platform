// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import {
  LAUNCHABLE_APP_CATEGORIES,
  LAUNCHABLE_APPS,
} from '@tuturuuu/utils/launchable-apps';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import vi from '../../../messages/vi.json';
import { EcosystemDirectory } from './portfolio-directory';

describe('portfolio ecosystem directory', () => {
  it('covers every registered application in both languages', () => {
    for (const category of LAUNCHABLE_APP_CATEGORIES) {
      expect(en.portfolio.categories).toHaveProperty(category);
      expect(vi.portfolio.categories).toHaveProperty(category);
    }
    for (const app of LAUNCHABLE_APPS) {
      expect(en.portfolio.directory).toHaveProperty(`${app.slug}.description`);
      expect(vi.portfolio.directory).toHaveProperty(`${app.slug}.description`);
    }
  });
  it('filters domains without losing the full catalog', () => {
    const apps = LAUNCHABLE_APPS.map((app) => ({
      ...app,
      url: app.productionUrl,
      description: app.title,
    }));
    render(<EcosystemDirectory apps={apps} copy={en.portfolio} />);
    expect(screen.getAllByRole('link')).toHaveLength(apps.length);
    fireEvent.click(
      screen.getByRole('button', { name: /Learning & development/ })
    );
    expect(screen.getAllByRole('link')).toHaveLength(
      apps.filter((app) => app.category === 'learning').length
    );
    expect(screen.queryByRole('heading', { name: 'Tasks' })).toBeNull();
    for (const category of ['office', 'knowledge'] as const) {
      const expected = apps.filter((app) => app.category === category);
      fireEvent.click(
        screen.getByRole('button', {
          name: `${en.portfolio.categories[category]}${expected.length}`,
        })
      );
      expect(
        screen.getAllByRole('heading', { level: 3 }).map((el) => el.textContent)
      ).toEqual(expected.map((app) => app.title));
    }
    fireEvent.click(screen.getByRole('button', { name: /All applications/ }));
    expect(screen.getByRole('heading', { name: 'Tasks' })).toBeDefined();
  });
});
