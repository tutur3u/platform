import { access, mocks } from './programming.test.fixtures';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  executeMeetingPlayground,
  joinMeetingProgramming,
  setMeetingProgramming,
} from './programming';
import {
  PROGRAMMING_HOST_ACCESS_REQUIRED,
  PROGRAMMING_LEARNER_ACCESS_REQUIRED,
} from '../lib/programming-access-codes';

const TENANT = '23d22ab9-8c8e-4562-a232-a401e15d3880';
const PROJECT = '00000000-0000-4000-8000-0000000000aa';
const selection = { kind: 'playground', id: PROJECT, language: 'javascript' };
const learner = {
  ...access,
  isHost: false,
  user: { id: 'learner' },
  meeting: { ...access.meeting, creator_id: 'host' },
} as typeof access;
const host = {
  ...access,
  user: { id: 'host' },
  meeting: { ...access.meeting, creator_id: 'host' },
} as typeof access;

const confirmed = '2026-11-01T00:00:00Z';
const identity = (provider: string, data: Record<string, unknown> = {}) => ({
  provider,
  identity_data: data,
});
const hosts = {
  emailStaff: {
    email: 'teacher@tuturuuu.com',
    email_confirmed_at: confirmed,
    identities: [identity('email')],
  },
  googleStaff: {
    email: 'teacher@tuturuuu.com',
    email_confirmed_at: confirmed,
    identities: [identity('email'), identity('google')],
  },
  homeTenantStaff: {
    email: 'teacher@tuturuuu.com',
    email_confirmed_at: confirmed,
    identities: [
      identity('azure', {
        tid: TENANT,
        iss: `https://login.microsoftonline.com/${TENANT}/v2.0`,
      }),
    ],
  },
  foreignTenantStaff: {
    email: 'teacher@tuturuuu.com',
    email_confirmed_at: confirmed,
    identities: [identity('email'), identity('azure', { tid: 'other' })],
  },
  bannedStaff: {
    email: 'teacher@tuturuuu.com',
    email_confirmed_at: confirmed,
    banned_until: '2099-01-01T00:00:00Z',
    identities: [identity('email')],
  },
  qaStaff: {
    email: 'qa+abcdefgh-1@tuturuuu.com',
    email_confirmed_at: confirmed,
    app_metadata: {
      qa_test: true,
      qa_staff: true,
      qa_expires_at: '2099-01-01T00:00:00Z',
    },
    identities: [identity('email')],
  },
  expiredQaStaff: {
    email: 'qa+abcdefgh-1@tuturuuu.com',
    email_confirmed_at: confirmed,
    app_metadata: {
      qa_test: true,
      qa_staff: true,
      qa_expires_at: '2026-01-01T00:00:00Z',
    },
    identities: [identity('email')],
  },
  qaParticipant: {
    email: 'qa+abcdefgh-2@tutur3u.com',
    email_confirmed_at: confirmed,
    app_metadata: {
      qa_test: true,
      qa_staff: false,
      qa_expires_at: '2099-01-01T00:00:00Z',
    },
    identities: [identity('email')],
  },
  paidOutsider: {
    email: 'teacher@example.com',
    email_confirmed_at: confirmed,
    identities: [identity('email')],
  },
};

const getUserById = vi.fn();
function entitlements({
  elevated = false,
  owner = true,
  learnerAllowed = false,
}: {
  elevated?: boolean;
  owner?: boolean;
  learnerAllowed?: boolean;
}) {
  mocks.elevated.mockImplementation(
    async (name: string, args: Record<string, string>) => {
      if (name === 'meeting_programming_elevated') return elevated;
      if (name === 'account_playgrounds_allowed')
        return args.p_actor_id === 'host' ? owner : learnerAllowed;
      throw new Error(`unexpected ${name}`);
    }
  );
}

beforeEach(() => {
  vi.stubEnv('TUTURUUU_AZURE_TENANT_ID', TENANT);
  // These learners hold the host's edit and run grant; admission is the subject.
  mocks.room.mockResolvedValue({
    selection,
    capabilities: {
      admin: false,
      edit: true,
      run: true,
      cursors: true,
      requested: false,
    },
  });
  mocks.metadata.mockResolvedValue({
    id: PROJECT,
    language: 'javascript',
    revision: 1,
    activeRun: null,
  });
  mocks.getPlayground.mockResolvedValue({
    id: PROJECT,
    name: 'Workshop',
    language: 'javascript',
  });
  mocks.ticket.mockResolvedValue({ token: 'ticket' });
  mocks.executeLegacy.mockResolvedValue({ runId: 'run' });
  vi.mocked(createAdminClient).mockResolvedValue({
    auth: { admin: { getUserById } },
  } as never);
});
afterEach(() => vi.unstubAllEnvs());

describe('learners in a staff host room', () => {
  it.each(['emailStaff', 'googleStaff', 'homeTenantStaff', 'qaStaff'] as const)(
    'join a non-elevated %s room on the host access alone',
    async (shape) => {
      entitlements({});
      getUserById.mockResolvedValue({
        data: { user: hosts[shape] },
        error: null,
      });
      await expect(joinMeetingProgramming(learner)).resolves.toMatchObject({
        token: 'ticket',
        selection,
      });
      expect(getUserById).toHaveBeenCalledWith('host');
      expect(mocks.ticket).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'learner',
          ownerId: 'host',
          role: 'editor',
          meetingId: undefined,
        }),
        expect.any(Function),
        false
      );
    }
  );

  it('runs code in a staff host room, charged to the host', async () => {
    entitlements({});
    getUserById.mockResolvedValue({
      data: { user: hosts.qaStaff },
      error: null,
    });
    await executeMeetingPlayground(learner, {
      operation: 'run',
      requestId: '00000000-0000-4000-8000-000000000001',
    });
    expect(mocks.executeLegacy).toHaveBeenCalledWith(
      'host',
      PROJECT,
      'run',
      '00000000-0000-4000-8000-000000000001',
      { stdin: undefined },
      undefined
    );
  });

  it('admits everyone in an elevated meeting without entitlement lookups', async () => {
    entitlements({ elevated: true, owner: false });
    await expect(joinMeetingProgramming(learner)).resolves.toMatchObject({
      token: 'ticket',
    });
    expect(mocks.elevated).not.toHaveBeenCalledWith(
      'account_playgrounds_allowed',
      expect.anything()
    );
    expect(getUserById).not.toHaveBeenCalled();
    expect(mocks.ticket).toHaveBeenCalledWith(
      expect.objectContaining({ meetingId: 'meeting' }),
      expect.any(Function),
      false
    );
  });
});

describe('rooms hosted by anyone else keep per-learner entitlement', () => {
  it.each([
    'foreignTenantStaff',
    'bannedStaff',
    'expiredQaStaff',
    'qaParticipant',
    'paidOutsider',
  ] as const)('refuses an unentitled learner in a %s room', async (shape) => {
    entitlements({});
    getUserById.mockResolvedValue({
      data: { user: hosts[shape] },
      error: null,
    });
    await expect(joinMeetingProgramming(learner)).rejects.toMatchObject({
      status: 403,
      code: PROGRAMMING_LEARNER_ACCESS_REQUIRED,
    });
    expect(mocks.ticket).not.toHaveBeenCalled();
  });

  it('admits an entitled learner without reading the host', async () => {
    entitlements({ learnerAllowed: true });
    await expect(joinMeetingProgramming(learner)).resolves.toMatchObject({
      token: 'ticket',
    });
    expect(getUserById).not.toHaveBeenCalled();
  });

  it('names the host when the host has no playground access to share', async () => {
    entitlements({ owner: false, learnerAllowed: true });
    await expect(joinMeetingProgramming(learner)).rejects.toMatchObject({
      status: 403,
      code: PROGRAMMING_HOST_ACCESS_REQUIRED,
    });
    expect(getUserById).not.toHaveBeenCalled();
  });

  it('fails closed when the host lookup fails', async () => {
    entitlements({});
    getUserById.mockResolvedValue({ data: { user: null }, error: {} });
    await expect(joinMeetingProgramming(learner)).rejects.toThrow(
      'Programming host lookup failed'
    );
    expect(mocks.ticket).not.toHaveBeenCalled();
  });
});

describe('host playground selection', () => {
  it('refuses an unentitled, non-elevated host with the host reason', async () => {
    entitlements({ owner: false });
    await expect(
      setMeetingProgramming(host, { ...selection })
    ).rejects.toMatchObject({
      status: 403,
      code: PROGRAMMING_HOST_ACCESS_REQUIRED,
    });
  });

  it('lets an elevated host switch the playground language', async () => {
    entitlements({ elevated: true, owner: false });
    await expect(
      setMeetingProgramming(host, { ...selection })
    ).resolves.toBeDefined();
    expect(mocks.room).toHaveBeenCalledWith(
      host,
      expect.objectContaining({ action: 'programming.set', selection })
    );
  });
});
