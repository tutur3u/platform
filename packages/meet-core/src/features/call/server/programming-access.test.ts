import { access, mocks } from './programming.test.fixtures';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  changeMeetingProgrammingAccess,
  setMeetingProgramming,
  checkMeetingProgramming,
  executeMeetingPlayground,
  joinMeetingProgramming,
  testMeetingProgramming,
} from './programming';
import { requestMeetingProgrammingEdit } from './programming-access';

const projectId = '00000000-0000-4000-8000-000000000030';
const LEARNER = '00000000-0000-4000-8000-000000000031';
const selection = { kind: 'playground', id: projectId, language: 'python' };
const participant = {
  ...access,
  isHost: false,
  displayName: 'Learner',
  user: { id: LEARNER },
} as typeof access;
const run = {
  operation: 'run',
  requestId: '00000000-0000-4000-8000-000000000032',
};
const viewer = {
  admin: false,
  edit: false,
  run: false,
  cursors: false,
  requested: false,
};

function roomAnswers(capabilities?: typeof viewer) {
  mocks.room.mockImplementation(async (_access, command: { action: string }) =>
    command.action === 'programming.read'
      ? { selection, ...(capabilities ? { capabilities } : {}) }
      : {}
  );
}

beforeEach(() => {
  vi.stubEnv('MEET_PLAYGROUND_EXECUTION_PROVIDER', 'cloudflare');
  mocks.elevated.mockResolvedValue(true);
  mocks.metadata.mockResolvedValue({
    language: 'python',
    revision: 3,
    activeRun: null,
  });
  mocks.ticket.mockImplementation(async (scope: { role: string }) => ({
    endpoint: 'wss://realtime.test/collaboration',
    token: 'ticket',
    actorId: 'presence',
    role: scope.role,
  }));
});
afterEach(() => vi.unstubAllEnvs());

describe('server-side Run permission', () => {
  it('rejects a view-only participant before any runner work', async () => {
    roomAnswers(viewer);
    await expect(
      executeMeetingPlayground(participant, run)
    ).rejects.toMatchObject({ status: 403, code: 'PROGRAMMING_RUN_FORBIDDEN' });
    expect(mocks.startCloud).not.toHaveBeenCalled();
    expect(mocks.metadata).not.toHaveBeenCalled();
  });

  it('rejects stop from a participant without run permission', async () => {
    roomAnswers(viewer);
    await expect(
      executeMeetingPlayground(participant, {
        ...run,
        operation: 'stop',
        runId: '00000000-0000-4000-8000-000000000033',
      })
    ).rejects.toMatchObject({ status: 403 });
  });

  it('runs for a participant the host granted run', async () => {
    roomAnswers({ ...viewer, run: true });
    mocks.startCloud.mockResolvedValue({ runId: 'run', startedAt: 1 });
    await expect(executeMeetingPlayground(participant, run)).resolves.toEqual({
      runId: 'run',
      startedAt: 1,
    });
  });

  it('fails closed for a non-host when the room predates permissions', async () => {
    roomAnswers(undefined);
    await expect(
      executeMeetingPlayground(participant, run)
    ).rejects.toMatchObject({ status: 403 });
    roomAnswers(undefined);
    mocks.startCloud.mockResolvedValue({ runId: 'run', startedAt: 1 });
    await expect(executeMeetingPlayground(access, run)).resolves.toBeDefined();
  });

  it('rejects problem tests without run permission', async () => {
    roomAnswers(viewer);
    await expect(
      testMeetingProgramming(participant, { source: 'print(1)' })
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe('server-side edit permission', () => {
  it('mints a viewer ticket for a view-only participant', async () => {
    roomAnswers(viewer);
    await expect(joinMeetingProgramming(participant)).resolves.toMatchObject({
      role: 'viewer',
      capabilities: { edit: false },
    });
    expect(mocks.ticket.mock.calls[0]?.[0]).toMatchObject({ role: 'viewer' });
  });

  it('mints an editor ticket once edit is granted, and owner for the host', async () => {
    roomAnswers({ ...viewer, edit: true, cursors: true });
    await expect(joinMeetingProgramming(participant)).resolves.toMatchObject({
      role: 'editor',
    });
    roomAnswers(viewer);
    await expect(joinMeetingProgramming(access)).resolves.toMatchObject({
      role: 'owner',
      capabilities: { admin: true, edit: true, run: true },
    });
  });

  it('refuses compile checks from a view-only participant', async () => {
    roomAnswers(viewer);
    await expect(
      checkMeetingProgramming(participant, {
        requestId: '00000000-0000-4000-8000-000000000034',
        language: 'python',
        files: [{ path: 'main.py', content: '' }],
      })
    ).rejects.toMatchObject({
      status: 403,
      code: 'PROGRAMMING_EDIT_FORBIDDEN',
    });
    expect(mocks.checkCloud).not.toHaveBeenCalled();
  });
});

describe('permission changes', () => {
  it('pushes revoked editors to the live code room', async () => {
    mocks.room.mockImplementation(
      async (_access, command: { action: string }) =>
        command.action === 'programming.access.set'
          ? {
              access: { editors: [], everyoneCursors: true },
              revoked: [LEARNER, 'device-guest'],
            }
          : { selection, capabilities: { ...viewer, admin: true } }
    );
    await expect(
      changeMeetingProgrammingAccess(access, { key: LEARNER, edit: false })
    ).resolves.toMatchObject({ access: { everyoneCursors: true } });
    expect(mocks.room.mock.calls[0]?.[1]).toEqual({
      action: 'programming.access.set',
      key: LEARNER,
      edit: false,
    });
    expect(mocks.pushAccess).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'owner', resourceId: projectId }),
      { downgrade: [LEARNER], viewerCursors: true, revision: 0 }
    );
  });

  it('keeps the room change when the live push fails', async () => {
    mocks.room.mockImplementation(
      async (_access, command: { action: string }) =>
        command.action === 'programming.access.set'
          ? { access: {}, revoked: [] }
          : { selection }
    );
    mocks.pushAccess.mockRejectedValue(new Error('offline'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(
      changeMeetingProgrammingAccess(access, { everyoneEdit: true })
    ).resolves.toBeDefined();
    expect(warn).toHaveBeenCalled();
  });

  it('rejects unknown fields before reaching the room', async () => {
    await expect(
      changeMeetingProgrammingAccess(access, { everyoneAdmin: true })
    ).rejects.toThrow();
    expect(mocks.room).not.toHaveBeenCalled();
  });

  it('forwards a raised hand with the caller name', async () => {
    mocks.room.mockResolvedValue({ access: { requests: [] } });
    await requestMeetingProgrammingEdit(participant, { raise: true });
    expect(mocks.room.mock.calls[0]?.[1]).toEqual({
      action: 'programming.access.request',
      raise: true,
      name: 'Learner',
    });
  });
});

describe('policy reaches new and reseeded code rooms', () => {
  it('signs the cursor switch and its revision into the join ticket', async () => {
    mocks.room.mockResolvedValue({
      selection,
      access: { everyoneCursors: true, revision: 4 },
      capabilities: viewer,
    });
    await joinMeetingProgramming(participant);
    expect(mocks.ticket.mock.calls[0]?.[0]).toMatchObject({
      role: 'viewer',
      access: { viewerCursors: true, revision: 4 },
    });
  });

  it('pushes the current policy after the host selects a resource', async () => {
    mocks.room.mockImplementation(
      async (_access, command: { action: string }) =>
        command.action === 'programming.read'
          ? { selection, access: { everyoneCursors: true, revision: 2 } }
          : { selection }
    );
    mocks.getPlayground.mockResolvedValue({ language: 'python', name: 'Demo' });
    await setMeetingProgramming(access, {
      kind: 'playground',
      id: projectId,
      language: 'python',
    });
    expect(mocks.pushAccess).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'owner', resourceId: projectId }),
      { downgrade: [], viewerCursors: true, revision: 2 }
    );
    // Selecting opens the host's own playground, restoring it if archived.
    expect(mocks.openPlayground).toHaveBeenCalledWith('actor', projectId);
  });

  it('does not wait on or log a push to a room that is not seeded yet', async () => {
    mocks.room.mockImplementation(
      async (_access, command: { action: string }) =>
        command.action === 'programming.read'
          ? { selection, access: { everyoneCursors: false, revision: 1 } }
          : { selection }
    );
    mocks.getPlayground.mockResolvedValue({ language: 'python', name: 'Demo' });
    mocks.pushAccess.mockReturnValue(new Promise(() => undefined));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    // A push that never settles does not hold the selection open.
    await setMeetingProgramming(access, {
      kind: 'playground',
      id: projectId,
      language: 'python',
    });
    mocks.pushAccess.mockRejectedValue(new Error('not seeded'));
    await setMeetingProgramming(access, {
      kind: 'playground',
      id: projectId,
      language: 'python',
    });
    await Promise.resolve();
    expect(warn).not.toHaveBeenCalled();
  });

  it('pushes a downgrade when the room confirms a former co-host lost edit', async () => {
    mocks.room.mockImplementation(
      async (_access, command: { action: string }) =>
        command.action === 'programming.access.set'
          ? { access: { revision: 3 }, revoked: [LEARNER] }
          : { selection, capabilities: { ...viewer, admin: true } }
    );
    await changeMeetingProgrammingAccess(access, { revokeSync: LEARNER });
    expect(mocks.room.mock.calls[0]?.[1]).toEqual({
      action: 'programming.access.set',
      revokeSync: LEARNER,
    });
    expect(mocks.pushAccess).toHaveBeenCalledWith(expect.anything(), {
      downgrade: [LEARNER],
      viewerCursors: false,
      revision: 3,
    });
  });
});
