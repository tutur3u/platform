// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, cleanup, waitFor } from '@testing-library/react';
import {
  VERIFIED_PAGE_SESSION,
  type VerifiedPageSession,
} from '@tuturuuu/utils/verified-page-session';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { withBridgeRequest } from '../server/request-context';
import { resolvePageScope } from './page-scope';
import { mount } from './page-scope.test-fixture';
import { installServerActionCallback } from './server-actions';

const LOGIN = 'sb-project-auth-token';
let callAction: (id: string, args: unknown[]) => Promise<unknown>;
vi.mock('@vitejs/plugin-rsc/browser', () => ({
  encodeReply: JSON.stringify,
  setServerCallback: (fn: typeof callAction) => {
    callAction = fn;
  },
}));
// The rights lookup of a person who is not in the workspace.
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => null,
}));
vi.mock('@tuturuuu/utils/workspace-user-link', () => ({
  getOutsiderWorkspaceId: async () => 'alpha-id',
  getUserGroupRoles: async () => [],
}));

const session: VerifiedPageSession = {
  assurance: ['aal1', null],
  authorization: null,
  login: { name: LOGIN, values: ['one'] },
  sessionId: 'session',
  userId: 'parent',
};

beforeEach(() => vi.stubGlobal('crypto', webcrypto));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('loads a page that calls an action on mount at most twice for a parent outside the workspace', async () => {
  const labels: (string | undefined)[] = [];
  let mounts = 0;
  await installServerActionCallback(async () => ({ value: 'ok' }));
  const { load } = await mount(
    '/alpha/coding',
    'alpha',
    false,
    () => {
      // Cap the failing path so a reload loop cannot exhaust the worker.
      if (++mounts <= 4) void callAction('coding#listCodingHistory', []);
    },
    async () => {
      const { access } = await withBridgeRequest(
        {
          locals: new Map([[VERIFIED_PAGE_SESSION, session]]),
          request: new Request('https://learn.tuturuuu.com/', {
            headers: { cookie: `${LOGIN}=one` },
          }),
        },
        () => resolvePageScope('alpha')
      );
      labels.push(access);
      return access;
    }
  );
  await waitFor(() => expect(load.mock.calls.length).toBeGreaterThan(1));
  // Leaves a loop the time to show itself.
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  expect(labels[0]).toBeTruthy();
  expect(new Set(labels).size).toBe(1);
  expect(mounts).toBe(1);
  expect(load).toHaveBeenCalledTimes(2);
});
