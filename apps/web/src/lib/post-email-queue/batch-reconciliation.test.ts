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

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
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
