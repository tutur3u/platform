import { describe, expect, it } from 'vitest';
import { classifyReturnAppResolveFailure } from './use-return-app';

describe('classifyReturnAppResolveFailure', () => {
  it('reports an invalid link only for the explicit server refusal', () => {
    expect(
      classifyReturnAppResolveFailure(new Error('Invalid returnUrl'))
    ).toBe('invalid');
  });

  it.each([
    new Error('Internal API request failed: 502'),
    new Error('Too many requests'),
    new TypeError('Failed to fetch'),
    'Invalid returnUrl',
    null,
  ])('keeps the retry card for other failures: %s', (error) => {
    expect(classifyReturnAppResolveFailure(error)).toBe('handoff');
  });
});
