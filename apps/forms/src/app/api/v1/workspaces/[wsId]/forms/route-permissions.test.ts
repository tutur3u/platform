// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultFormStudioInput } from '@/features/forms/schema';
import { FormTaskAutomationForbiddenError } from '@/features/forms/server/errors';
import { createTestFormDefinition } from '@/features/forms/test-support/form-fixtures';

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  definition: vi.fn(),
  save: vi.fn(),
  client: vi.fn(),
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => undefined,
}));
vi.mock('@/features/forms/route-utils', () => ({
  getWorkspaceRouteContext: mocks.context,
  parseFormIdParam: (value: string) => value,
}));
vi.mock('@/features/forms/server', () => ({
  fetchFormDefinition: mocks.definition,
  getPrivateFormsClient: mocks.client,
  listFormResponses: vi.fn(),
  listForms: vi.fn(),
  saveFormDefinition: mocks.save,
}));

import { POST as copyForm } from './[formId]/copy/route';
import {
  DELETE as clearResponses,
  GET as readResponses,
} from './[formId]/responses/route';
import {
  DELETE as deleteForm,
  GET as readForm,
  PUT as saveForm,
} from './[formId]/route';
import { GET as listAll, POST as createForm } from './route';

const member = {
  adminClient: {},
  user: { id: 'user' },
  wsId: 'ws',
  isMember: true,
  canManageForms: true,
  canManageProjects: true,
  canViewAnalytics: true,
};
const params = { params: Promise.resolve({ wsId: 'ws', formId: 'form' }) };
const request = (method: string) =>
  new NextRequest('https://forms.test/api', {
    method,
    ...(method === 'POST' || method === 'PUT'
      ? { body: JSON.stringify(createDefaultFormStudioInput()) }
      : {}),
  });

const writes = [
  ['create', 'POST', createForm],
  ['save', 'PUT', saveForm],
  ['copy', 'POST', copyForm],
  ['delete', 'DELETE', deleteForm],
  ['clear responses', 'DELETE', clearResponses],
] as const;
const reads = [
  ['list', 'GET', listAll],
  ['read', 'GET', readForm],
  ['read responses', 'GET', readResponses],
] as const;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.context.mockResolvedValue(member);
});

describe('forms route permissions', () => {
  it.each(writes)(
    'refuses %s with 403 without manage_forms',
    async (_name, method, handler) => {
      mocks.context.mockResolvedValue({ ...member, canManageForms: false });

      expect((await handler(request(method), params)).status).toBe(403);
      expect(mocks.save).not.toHaveBeenCalled();
      expect(mocks.client).not.toHaveBeenCalled();
    }
  );

  it.each([...writes, ...reads])(
    'refuses %s with 403 for a non-member',
    async (_name, method, handler) => {
      mocks.context.mockResolvedValue({ ...member, isMember: false });

      expect((await handler(request(method), params)).status).toBe(403);
    }
  );

  it.each(reads)(
    'refuses %s with 403 without any forms permission',
    async (_name, method, handler) => {
      mocks.context.mockResolvedValue({
        ...member,
        canManageForms: false,
        canViewAnalytics: false,
      });

      expect((await handler(request(method), params)).status).toBe(403);
    }
  );

  it.each([
    ['create', 'POST', createForm],
    ['save', 'PUT', saveForm],
  ] as const)(
    'refuses a task automation change on %s with 403 without manage_projects',
    async (_name, method, handler) => {
      mocks.context.mockResolvedValue({ ...member, canManageProjects: false });
      mocks.save.mockRejectedValue(new FormTaskAutomationForbiddenError());

      expect((await handler(request(method), params)).status).toBe(403);
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({ canManageProjects: false })
      );
    }
  );

  it('copies a form without its task automation when the actor lacks manage_projects', async () => {
    const base = createTestFormDefinition({ wsId: 'ws' });
    const autoCreateTask = {
      enabled: true,
      listId: '50000000-0000-0000-0000-000000000099',
      titlePrefix: '[Lead]',
    };
    mocks.definition.mockResolvedValue({
      ...base,
      settings: { ...base.settings, autoCreateTask },
    });
    mocks.save.mockResolvedValue('copy');

    mocks.context.mockResolvedValue({ ...member, canManageProjects: false });
    expect((await copyForm(request('POST'), params)).status).toBe(201);
    mocks.context.mockResolvedValue(member);
    expect((await copyForm(request('POST'), params)).status).toBe(201);

    expect(
      mocks.save.mock.calls.map(([call]) => call.input.settings.autoCreateTask)
    ).toEqual([
      { enabled: false, listId: null, titlePrefix: '' },
      autoCreateTask,
    ]);
  });
});
