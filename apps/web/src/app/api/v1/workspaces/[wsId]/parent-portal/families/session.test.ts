import { describe, it, expect, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('../staff-parent-portal', () => ({ handleStaffParentPortal: vi.fn() }));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth: (_handler: unknown, options: unknown) => options,
}));
import { GET as list, POST as verify } from './route';
import { GET as preview } from './[verificationId]/route';
import { POST as publish } from './[verificationId]/publish/route';
import { POST as revoke } from './[verificationId]/revoke/route';

describe('Contacts staff portal session policy', () => {
  it.each(Object.entries({ list, verify, preview, publish, revoke }))(
    'accepts only Contacts as the additional app audience for %s',
    (_name, policy) => {
      expect(policy).toMatchObject({
        allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true },
      });
    }
  );
});
