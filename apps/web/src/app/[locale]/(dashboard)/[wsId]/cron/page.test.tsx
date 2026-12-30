import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  permissions: null as { granted: string[]; wsId: string } | null,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () =>
    state.permissions && {
      containsPermission: (permission: string) =>
        state.permissions?.granted.includes(permission),
      wsId: state.permissions.wsId,
    },
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('@tuturuuu/ui/custom/feature-summary', () => ({ default: () => null }));
vi.mock('@/components/loading-statistic-card', () => ({ default: () => null }));
vi.mock('./executions', () => ({ default: () => null }));
vi.mock('./jobs', () => ({ default: () => null }));
vi.mock('./platform-jobs', () => ({
  PlatformJobs: () => <p>platform jobs</p>,
}));

import CronPage from './page';

const html = async () =>
  renderToStaticMarkup(
    await CronPage({ params: Promise.resolve({ wsId: 'internal' }) })
  );

beforeEach(() => {
  state.permissions = {
    granted: ['ai_lab', 'manage_workspace_secrets'],
    wsId: ROOT_WORKSPACE_ID,
  };
});

it('shows the platform jobs to an operator of the root workspace', async () => {
  expect(await html()).toContain('platform jobs');
});

it.each([
  ['without the permission', { granted: ['ai_lab'], wsId: ROOT_WORKSPACE_ID }],
  [
    'in another workspace',
    { granted: ['manage_workspace_secrets'], wsId: 'other' },
  ],
  ['when signed out', null],
])('hides them %s', async (_name, permissions) => {
  state.permissions = permissions;
  expect(await html()).not.toContain('platform jobs');
});
