import { handleUpdateWorkspaceUserRequest } from '@tuturuuu/users-core/routes/users/workspace-user';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  autoSkipOldApprovedPostChecks,
  processPostEmailQueueBatch,
  sendPostEmailImmediately,
} from '@/lib/post-email-queue';
import {
  createCheckRow,
  createQueueRow,
  createSbAdminMock,
  GROUP_ID,
  POST_ID,
  QUEUE_ID,
  RECIPIENT_EMAIL,
  SENDER_PLATFORM_USER_ID,
  USER_ID,
  USER_ID_2,
  WS_ID,
} from './batch-test-utils';
import { POST_EMAIL_RECONCILIATION_REQUIRED } from './constants';

const { createAdminClient, send } = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  send: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({ createAdminClient }));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async (id: string) => id,
  getPermissions: async () => ({
    containsPermission: (permission: string) => permission === 'update_users',
  }),
}));
vi.mock('@tuturuuu/utils/workspace-user-link', () => ({
  getWorkspaceUserLinkForUser: async () => null,
}));
vi.mock('@tuturuuu/email-service', () => ({
  EmailService: { fromWorkspace: async () => ({ send }) },
}));
vi.mock('./render-post-email', () => ({
  renderPostEmail: async () => '<html />',
}));

function forceSend(sbAdmin: ReturnType<typeof createSbAdminMock>['sbAdmin']) {
  return sendPostEmailImmediately(sbAdmin as never, {
    wsId: WS_ID,
    groupId: GROUP_ID,
    postId: POST_ID,
    userId: USER_ID,
    senderPlatformUserId: SENDER_PLATFORM_USER_ID,
  });
}

describe('lesson email claim reconciliation', () => {
  beforeEach(() => {
    send.mockReset();
  });

  it('preserves ambiguous and in-flight claims through the age-skip pass', async () => {
    const processing = {
      batch_id: 'in-flight',
      claimed_at: '2026-11-30T12:00:00Z',
      status: 'processing',
    } as const;
    const { sbAdmin, state } = createSbAdminMock({
      checkRows: [
        createCheckRow({ user_id: USER_ID, userEmail: RECIPIENT_EMAIL }),
      ],
      queueRows: [
        createQueueRow({ id: QUEUE_ID, user_id: USER_ID, status: 'failed' }),
        createQueueRow({ id: 'queued-old', user_id: USER_ID_2 }),
        createQueueRow({
          id: 'processing-old',
          user_id: 'processing-user',
          ...processing,
        }),
      ],
    });
    send.mockImplementation(async (_params, options) => {
      expect(await options.beforeProviderSend()).toBe(true);
      return { success: false, deliveryOutcome: 'unknown' };
    });

    expect(await forceSend(sbAdmin)).toMatchObject({
      status: 'reconciliation_required',
    });
    const oldChecks = {
      eq: () => oldChecks,
      not: () => oldChecks,
      lt: () => oldChecks,
      order: () => oldChecks,
      range: async () => ({
        data: state.queueRows.map(({ post_id, user_id }) => ({
          post_id,
          user_id,
        })),
        error: null,
      }),
    };
    const approvalUpdate = {
      eq: () => approvalUpdate,
      or: () => approvalUpdate,
      select: async () => ({
        data: [{ post_id: POST_ID, user_id: USER_ID_2 }],
        error: null,
      }),
    };
    const ageAdmin = {
      ...sbAdmin,
      schema: () => ({
        from: () => ({ select: () => oldChecks, update: () => approvalUpdate }),
      }),
    };

    await expect(
      autoSkipOldApprovedPostChecks(ageAdmin as never)
    ).resolves.toBe(1);
    expect(state.queueRows[0]).toMatchObject({
      status: 'skipped',
      last_error: POST_EMAIL_RECONCILIATION_REQUIRED,
      attempt_count: 1,
    });
    expect(state.queueRows[1]).toMatchObject({ status: 'skipped' });
    expect(state.queueRows[2]).toMatchObject(processing);
    expect(await forceSend(sbAdmin)).toMatchObject({
      status: 'reconciliation_required',
    });
    expect(send).toHaveBeenCalledOnce();
  });

  it.each([{ archived: true }, { archived_until: '2999-01-01T00:00:00Z' }])(
    'preserves an ambiguous in-flight send through archive and unarchive (%j)',
    async (archive) => {
      const { sbAdmin, state } = createSbAdminMock({
        checkRows: [
          createCheckRow({ user_id: USER_ID, userEmail: RECIPIENT_EMAIL }),
        ],
        queueRows: [],
      });
      const workspaceUser: {
        archived: boolean;
        archived_until: string | null;
      } = {
        archived: false,
        archived_until: null,
      };
      createAdminClient.mockResolvedValue({
        ...sbAdmin,
        from(table: string) {
          if (table === 'workspace_users') {
            const query = {
              select: () => query,
              eq: () => query,
              single: async () => ({ data: { ...workspaceUser }, error: null }),
            };
            return query;
          }
          if (table === 'workspace_user_status_changes') {
            return { insert: async () => ({ error: null }) };
          }
          return sbAdmin.from(table);
        },
        rpc: async (
          _name: string,
          { p_payload }: { p_payload: Partial<typeof workspaceUser> }
        ) => {
          Object.assign(workspaceUser, p_payload);
          return { data: { id: USER_ID }, error: null };
        },
      });
      const updateArchive = (body: Partial<typeof workspaceUser>) =>
        handleUpdateWorkspaceUserRequest(
          new Request(
            `https://contacts.tuturuuu.com/api/v1/workspaces/${WS_ID}/users/${USER_ID}`,
            {
              method: 'PUT',
              body: JSON.stringify(body),
            }
          ),
          { params: Promise.resolve({ wsId: WS_ID, userId: USER_ID }) },
          { id: SENDER_PLATFORM_USER_ID }
        );

      send.mockImplementation(async (_params, options) => {
        expect(await options.beforeProviderSend()).toBe(true);
        const claim = state.queueRows[0]?.batch_id;
        expect((await updateArchive(archive)).status).toBe(200);
        expect(state.queueRows[0]).toMatchObject({
          status: 'processing',
          batch_id: claim,
        });
        return { success: false, deliveryOutcome: 'unknown' };
      });

      expect(await forceSend(sbAdmin)).toMatchObject({
        status: 'reconciliation_required',
      });
      expect((await updateArchive({ archived: false })).status).toBe(200);
      expect(workspaceUser).toEqual({ archived: false, archived_until: null });
      expect(await forceSend(sbAdmin)).toMatchObject({
        status: 'reconciliation_required',
      });
      expect(send).toHaveBeenCalledOnce();
    }
  );

  it.each(['manual', 'drain'])(
    'releases a %s prefetch failure before delivery',
    async (mode) => {
      const shouldFailPostPrefetch = vi
        .fn()
        .mockReturnValueOnce(true)
        .mockReturnValue(false);
      const { sbAdmin, state } = createSbAdminMock({
        shouldFailPostPrefetch,
        checkRows: [
          createCheckRow({ user_id: USER_ID, userEmail: RECIPIENT_EMAIL }),
        ],
        queueRows: [
          createQueueRow({
            id: QUEUE_ID,
            user_id: USER_ID,
            status: 'failed',
            attempt_count: 2,
          }),
        ],
      });

      const run = async () =>
        mode === 'manual'
          ? forceSend(sbAdmin)
          : (await processPostEmailQueueBatch(sbAdmin as never)).results[0];

      expect(await run()).toMatchObject({ status: 'failed' });
      expect(state.queueRows[0]).toMatchObject({
        status: 'failed',
        attempt_count: 2,
      });
      expect(send).not.toHaveBeenCalled();

      send.mockImplementation(async (_params, options) => {
        expect(await options.beforeProviderSend()).toBe(true);
        return { success: true, deliveryOutcome: 'accepted' };
      });
      expect(await run()).toMatchObject({ status: 'sent' });
      expect(state.queueRows[0]).toMatchObject({
        status: 'sent',
        attempt_count: 3,
      });
    }
  );
});
