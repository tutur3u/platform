import { describe, expect, it } from 'vitest';
import { supportGroupHint } from './tutoring-support-group-hint';

const ACTIVE = '11111111-1111-4111-8111-111111111111';
const ARCHIVED = '22222222-2222-4222-8222-222222222222';

describe('supportGroupHint', () => {
  it('stays silent until the active groups are known', () => {
    expect(supportGroupHint([], null)).toBeNull();
    expect(supportGroupHint([ARCHIVED], null)).toBeNull();
  });

  it('flags a policy with no needs-tutoring group', () => {
    expect(supportGroupHint([], [ACTIVE])).toBe('none');
  });

  it('flags a configured group that is no longer active', () => {
    expect(supportGroupHint([ACTIVE, ARCHIVED], [ACTIVE])).toBe('inactive');
  });

  it('matches group ids without regard to case', () => {
    expect(supportGroupHint([ACTIVE], [ACTIVE.toUpperCase()])).toBeNull();
  });

  it('is silent when every configured group is active', () => {
    expect(supportGroupHint([ACTIVE], [ACTIVE, ARCHIVED])).toBeNull();
  });
});
