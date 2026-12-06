import { expect, test } from 'vitest';
import { classifyPresortDefault } from './presort';

test('defaults dropped security/gap fixtures to internal without emitting raw text', () => {
  const fixtures = [
    {
      path: 'platform/features/usage-accounting-guards.mdx',
      synthetic:
        'Fail-closed safety guards. Capacity checks do not yet atomically reserve concurrent uploads and still require coverage.',
      expectedRules: ['security-controls', 'known-unfixed-gap'],
    },
    {
      path: 'platform/features/notification-access.mdx',
      synthetic:
        'Routes use the service role; anon and authenticated roles hold no privileges on public.notifications. Row-level policies provide defence in depth; inert rows are left for a separate batched cleanup.',
      expectedRules: [
        'security-controls',
        'rls-grants',
        'service-role',
        'known-unfixed-gap',
      ],
    },
  ] as const;

  for (const fixture of fixtures) {
    const result = classifyPresortDefault(fixture.synthetic);
    expect(result.defaultDisposition).toBe('internal');
    expect(result.matchedRules).toEqual(fixture.expectedRules);
    expect(JSON.stringify(result)).not.toContain('public.notifications');
    expect(JSON.stringify(result)).not.toContain('concurrent uploads');
    expect(fixture.path.startsWith('platform/features/')).toBe(true);
  }
});

test('leaves ordinary user-facing product prose in review disposition', () => {
  const result = classifyPresortDefault(
    'Create tasks, organize your calendar, and track daily progress in one workspace.'
  );
  expect(result).toEqual({
    defaultDisposition: 'review',
    matchedRules: [],
  });
});
