import { beforeEach, expect, it, vi } from 'vitest';

const hostWorkspace = 'd290f1ee-6c54-4b01-90e6-d701748f0851';
const alternate = '74c21735-8150-46c3-aaf8-e56ebb14dcee';
const meetingId = '1f93de4c-aa24-4567-a9f7-cadb0123b8df';
const viewer = '5cfa4341-d7bf-4a85-97e4-07b5606af718';
const mocks = vi.hoisted(() => ({
  manage: vi.fn(),
  models: vi.fn(),
  settings: vi.fn(),
  write: vi.fn(),
  allowedPayer: vi.fn(),
  resolvePayer: vi.fn(),
  list: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../../../../../features/call/server/room-service', () => ({
  roomRoute: async (
    _request: Request,
    _meetingId: string,
    call: (access: unknown) => Promise<unknown>
  ) =>
    call({
      meeting: { id: meetingId, ws_id: hostWorkspace, creator_id: viewer },
      user: { id: viewer },
    }),
}));
vi.mock(
  '../../../../../features/live-assistant/server/meet-ai-credit-source',
  async (original) => ({
    ...(await original<
      typeof import('../../../../../features/live-assistant/server/meet-ai-credit-source')
    >()),
    canAuthorizeRoomAiSettings: mocks.manage,
    listMeetAiCreditWorkspaces: mocks.list,
    meetAiSourceAuthority: { canAdministerCredits: mocks.allowedPayer },
  })
);
vi.mock(
  '../../../../../features/live-assistant/server/meet-ai-model-choice',
  async (original) => ({
    ...(await original<
      typeof import('../../../../../features/live-assistant/server/meet-ai-model-choice')
    >()),
    readMeetAiPlanModels: mocks.models,
  })
);
vi.mock(
  '../../../../../features/live-assistant/server/meet-ai-settings',
  async (original) => ({
    ...(await original<
      typeof import('../../../../../features/live-assistant/server/meet-ai-settings')
    >()),
    readRoomAiSettings: mocks.settings,
    resolveRoomAiPayer: mocks.resolvePayer,
    writeRoomAiSettings: mocks.write,
  })
);
vi.mock('../../../../../features/meeting-ai/server/workspace-gate', () => ({
  meetAiGateEnv: async () => ({}),
  passesMeetAiOperatorControls: () => true,
}));

import { GET, PATCH } from './route';

const params = { params: Promise.resolve({ meetingId }) };
const url = 'https://meet.example.test/ai-settings';
function selectAlternate() {
  return PATCH(
    new Request(url, {
      method: 'PATCH',
      body: JSON.stringify({
        creditSource: { kind: 'workspace', workspaceId: alternate },
      }),
    }),
    params
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.manage.mockResolvedValue(true);
  mocks.settings.mockResolvedValue(null);
  mocks.resolvePayer.mockResolvedValue({ workspaceId: hostWorkspace });
  mocks.models.mockResolvedValue([]);
  mocks.list.mockResolvedValue([{ id: alternate, name: 'Project team' }]);
});

it('returns the discovered spend destinations only to a settings manager', async () => {
  await expect(GET(new Request(url), params)).resolves.toMatchObject({
    canManage: true,
    creditSource: { kind: 'host_workspace' },
    creditWorkspaces: [{ id: alternate, name: 'Project team' }],
  });
  expect(mocks.list).toHaveBeenCalledWith(viewer, hostWorkspace);
  mocks.manage.mockResolvedValue(false);
  await expect(GET(new Request(url), params)).resolves.toMatchObject({
    canManage: false,
    creditWorkspaces: [],
  });
  expect(mocks.list).toHaveBeenCalledOnce();
});

it('denies a direct PATCH when the host cannot spend from the requested workspace', async () => {
  mocks.allowedPayer.mockResolvedValue(false);
  await expect(selectAlternate()).rejects.toMatchObject({
    status: 403,
    code: 'credit_source_revoked',
  });
  expect(mocks.allowedPayer).toHaveBeenCalledWith(viewer, alternate);
  expect(mocks.models).not.toHaveBeenCalled();
  expect(mocks.write).not.toHaveBeenCalled();
});

it('checks the selected workspace plan before saving an authorized alternate payer', async () => {
  mocks.allowedPayer.mockResolvedValue(true);
  await expect(selectAlternate()).resolves.toMatchObject({
    canManage: true,
    creditSource: { kind: 'workspace', workspaceId: alternate },
  });
  expect(mocks.models).toHaveBeenCalledWith(alternate);
  expect(mocks.write).toHaveBeenCalledExactlyOnceWith(
    meetingId,
    expect.objectContaining({
      creditSource: { kind: 'workspace', workspaceId: alternate },
    }),
    alternate,
    viewer
  );
});

it('redacts another billing administrator’s payer and models from a settings manager', async () => {
  mocks.settings.mockResolvedValue({
    settings: {
      creditSource: { kind: 'workspace', workspaceId: alternate },
      models: { chat: 'selected-model' },
    },
    payerWorkspaceId: alternate,
    authorizedBy: 'a-different-administrator',
  });
  mocks.resolvePayer.mockResolvedValue({ workspaceId: alternate });
  mocks.allowedPayer.mockResolvedValue(false);
  mocks.list.mockResolvedValue([]);
  const result: unknown = await GET(new Request(url), params);
  expect(result).toMatchObject({
    canManage: true,
    creditSource: { kind: 'host_workspace' },
    creditWorkspaces: [],
    eligibleModels: { chat: [], summary: [], transcription_notes: [] },
    models: { chat: null },
    refusal: { code: 'credit_source_revoked', fix: 'switch_credit_source' },
  });
  expect(JSON.stringify(result)).not.toContain(alternate);
  expect(JSON.stringify(result)).not.toContain('selected-model');
  expect(mocks.models).not.toHaveBeenCalled();
});
