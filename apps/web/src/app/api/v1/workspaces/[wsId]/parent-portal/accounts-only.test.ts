import {
  CONTACTS_EDUCATION_EXTRAS,
  CONTACTS_PARENT_ACCOUNTS,
} from '@tuturuuu/users-core/lib/education-extras';
import { withPostApprovalReset } from '@tuturuuu/users-core/lib/post-approval-reset';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleStaffAccounts } from './staff-accounts';
import { handleStaffAnnouncements } from './staff-announcements';
import { handleStaffClasses } from './staff-classes';
import { handleStaffMessageMedia } from './staff-message-media';
import { handleStaffParentPortal } from './staff-parent-portal';
import { handleStaffReports } from './staff-reports';

// The release switches keep their real values here.
const deps = vi.hoisted(() => ({ getPermissions: vi.fn(), rpc: vi.fn() }));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: deps.getPermissions,
}));
vi.mock('@tuturuuu/email-service', () => ({ EmailService: {} }));
vi.mock('@/lib/topic-announcements-email', () => ({ htmlEscape: String }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => {
    throw new Error('tests must inject the rpc');
  }),
}));

const id = '7a000000-0000-4000-8000-000000000001';
const staff = { id: '7a000000-0000-4000-8000-000000000002', email: null };
const get = () => new Request('https://example.test/x');
const post = (body: unknown) =>
  new Request('https://example.test/x', {
    method: 'POST',
    body: JSON.stringify(body),
  });
const rpc = async () => deps.rpc;

describe('parent accounts without the other education features', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    deps.getPermissions.mockResolvedValue({
      wsId: id,
      containsPermission: () => true,
    });
    deps.rpc.mockResolvedValue({
      data: {
        counts: { all: 0, attention: 0, none: 0, invited: 0, verified: 0 },
        students: [],
      },
      error: null,
    });
  });

  it('answers the accounts list', async () => {
    expect(CONTACTS_PARENT_ACCOUNTS).toBe(true);
    const response = await handleStaffAccounts(get(), staff, id, rpc);
    expect(response.status).toBe(200);
  });

  it('keeps every other education route closed, even to a manager', async () => {
    expect(CONTACTS_EDUCATION_EXTRAS).toBe(false);
    const answers = await Promise.all([
      ...[
        { type: 'classes' as const },
        { type: 'class' as const, classId: id },
        { type: 'publish' as const },
        { type: 'withdraw' as const },
      ].map((action) => handleStaffClasses(post({}), staff, id, action, rpc)),
      ...[
        { type: 'list' as const },
        { type: 'announce' as const },
        { type: 'people' as const },
        { type: 'save_draft' as const, draftId: id },
        { type: 'delete_draft' as const, draftId: id },
        { type: 'send_more' as const, announcementId: id },
        { type: 'withdraw' as const, announcementId: id },
      ].map((action) =>
        handleStaffAnnouncements(post({}), staff, id, action, rpc)
      ),
      ...[
        { type: 'start' as const },
        { type: 'finish' as const, mediaId: id },
        { type: 'read' as const },
      ].map((action) =>
        handleStaffMessageMedia(post({}), staff, id, action, rpc)
      ),
      ...(['status', 'send'] as const).map((action) =>
        handleStaffReports(post({}), staff, id, action, rpc)
      ),
      ...[
        { type: 'records' as const, verificationId: id, reportId: id },
        { type: 'daily' as const, verificationId: id, postId: id },
        { type: 'invoice' as const, verificationId: id, invoiceId: id },
        { type: 'comment' as const, verificationId: id },
      ].map((action) =>
        handleStaffParentPortal(post({}), staff, id, action, rpc)
      ),
    ]);
    expect(answers.map(({ status }) => status)).toEqual(answers.map(() => 404));
    expect(deps.rpc).not.toHaveBeenCalled();
  });
  it('keeps the approval of a post when somebody edits it', async () => {
    const db = {
      from: vi.fn(() => {
        throw new Error('an edit must not look for an approval');
      }),
    };
    const patch = { title: 'New title' };
    expect(
      await withPostApprovalReset(
        db as unknown as Parameters<typeof withPostApprovalReset>[0],
        { canApprove: false, postId: id, wsId: id },
        patch
      )
    ).toBe(patch);
  });
});
