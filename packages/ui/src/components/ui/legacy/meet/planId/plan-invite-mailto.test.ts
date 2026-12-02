import { describe, expect, it } from 'vitest';
import { buildPlanInviteMailto } from './plan-invite-mailto';

describe('buildPlanInviteMailto', () => {
  it('keeps reserved characters in the plan name inside the encoded subject and body', () => {
    const href = buildPlanInviteMailto({
      subject: 'Meet: Q&A #3?',
      lines: ['Hi,', 'Visit https://tuturuuu.com/meet/plans/abc?x=1&y=2'],
    });
    const url = new URL(href);

    expect(url.protocol).toBe('mailto:');
    expect(url.searchParams.get('subject')).toBe('Meet: Q&A #3?');
    expect(url.searchParams.get('body')).toBe(
      'Hi,\n\nVisit https://tuturuuu.com/meet/plans/abc?x=1&y=2'
    );
    expect([...url.searchParams.keys()]).toEqual(['subject', 'body']);
  });
});
