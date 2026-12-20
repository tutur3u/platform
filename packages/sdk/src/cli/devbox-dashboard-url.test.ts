import { expect, it } from 'vitest';
import { getDevboxRunnerDashboardUrl } from './devbox-setup-service';
import { ROOT_WORKSPACE_ID } from './workspace-identity';

it('links directly to the mounted admin runner with an encoded fragment', () => {
  expect(getDevboxRunnerDashboardUrl('runner #1')).toBe(
    `https://tuturuuu.com/admin/${ROOT_WORKSPACE_ID}/devboxes#runner-runner%20%231`
  );
});
