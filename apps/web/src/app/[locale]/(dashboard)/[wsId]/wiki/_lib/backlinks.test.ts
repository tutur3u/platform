import { describe, expect, it } from 'vitest';
import { groupWikiBacklinks } from './backlinks';

const spaces = [
  { id: 'a', slug: 'handbook', title: 'Handbook' },
  { id: 'b', slug: 'zeta', title: 'Zeta notes' },
  { id: 'c', slug: 'alpha', title: 'Alpha team' },
];

describe('groupWikiBacklinks', () => {
  it('groups by space, current space first, and drops unreadable spaces and self links', () => {
    const groups = groupWikiBacklinks(
      [
        { space_id: 'b', path: 'plan', title: 'Plan' },
        { space_id: 'a', path: 'setup', title: 'Setup' },
        { space_id: 'a', path: 'overview', title: 'Overview' },
        { space_id: 'hidden', path: 'secret', title: 'Secret title' },
        { space_id: 'c', path: 'intro', title: 'Intro' },
        { space_id: 'c', path: 'intro', title: 'Intro' },
        { space_id: 'a', path: 'faq', title: 'FAQ' },
      ],
      spaces,
      { id: 'a', path: 'overview' }
    );
    expect(groups).toEqual([
      {
        slug: 'handbook',
        title: 'Handbook',
        current: true,
        links: [
          { path: 'faq', title: 'FAQ' },
          { path: 'setup', title: 'Setup' },
        ],
      },
      {
        slug: 'alpha',
        title: 'Alpha team',
        current: false,
        links: [{ path: 'intro', title: 'Intro' }],
      },
      {
        slug: 'zeta',
        title: 'Zeta notes',
        current: false,
        links: [{ path: 'plan', title: 'Plan' }],
      },
    ]);
    expect(JSON.stringify(groups)).not.toContain('Secret');
  });

  it('returns no groups when nothing readable links here', () => {
    expect(
      groupWikiBacklinks(
        [{ space_id: 'a', path: 'overview', title: 'Self' }],
        spaces,
        { id: 'a', path: 'overview' }
      )
    ).toEqual([]);
  });
});
