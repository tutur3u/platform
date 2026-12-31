import { EmailService } from '@tuturuuu/email-service';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { resolveInternalAppUrl } from '@tuturuuu/utils/app-url';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { htmlEscape } from '@/lib/topic-announcements-email';

export type ParentInviteEmail = {
  actorId: string;
  email: string;
  guardianId: string;
  token: string;
  wsId: string;
};

/** Learn hosts the page where a parent signs in and accepts. */
export function parentInviteUrl(wsId: string, token: string) {
  const origin = resolveInternalAppUrl({
    appName: 'learn',
    candidates: [
      process.env.LEARN_APP_URL,
      process.env.NEXT_PUBLIC_LEARN_APP_URL,
    ],
    fallback:
      process.env.NODE_ENV === 'production'
        ? 'https://learn.tuturuuu.com'
        : 'http://localhost:7812',
  });
  const url = new URL('/parent-invite', origin);
  url.searchParams.set('workspace', wsId);
  url.searchParams.set('token', token);
  // The page then speaks about the parent app instead of Learn.
  url.searchParams.set('app', 'easy');
  return url.toString();
}

/** Names no student: the address may have been typed wrong. */
export function parentInviteContent(url: string) {
  const href = htmlEscape(url);
  return {
    subject:
      '[EASY Learning Center] Lời mời dành cho phụ huynh / Parent invitation',
    html: `<!DOCTYPE html>
<html>
  <body style="font-family: sans-serif; line-height: 1.5; color: #111;">
    <p>EASY Learning Center mời bạn xem báo cáo, điểm và hóa đơn của con trong ứng dụng dành cho phụ huynh.</p>
    <p>Hãy đăng nhập hoặc tạo tài khoản Tuturuuu bằng chính địa chỉ email này, rồi chấp nhận lời mời. Trung tâm sẽ xác minh trước khi chia sẻ. Liên kết dùng được một lần, trong 14 ngày.</p>
    <p><a href="${href}">Chấp nhận lời mời</a></p>
    <hr />
    <p>EASY Learning Center invites you to see your child's reports, grades and invoices in its parent app.</p>
    <p>Sign in or create a Tuturuuu account with this email address, then accept the invitation. The center verifies you before it shares anything. The link works once, for 14 days.</p>
    <p><a href="${href}">Accept the invitation</a></p>
    <p style="color: #666; font-size: 12px;">Nếu bạn không mong đợi email này, hãy bỏ qua. / If you did not expect this email, you can ignore it.</p>
  </body>
</html>`,
    text: `EASY Learning Center mời bạn xem báo cáo, điểm và hóa đơn của con. Đăng nhập bằng địa chỉ email này và chấp nhận lời mời trong 14 ngày:\n${url}\n\nEASY Learning Center invites you to see your child's reports, grades and invoices. Sign in with this email address and accept within 14 days:\n${url}`,
  };
}

/** False when the email was not sent, so nobody has the link. */
export async function sendParentInvite({
  actorId,
  email,
  guardianId,
  token,
  wsId,
}: ParentInviteEmail) {
  try {
    const db = await createAdminClient({ noCookie: true });
    // Workspaces without their own mail credentials send through the root
    // account; limits, the blocklist and the audit stay with `wsId`.
    const { data: own, error } = await db
      .from('workspace_email_credentials')
      .select('ws_id')
      .eq('ws_id', wsId)
      .maybeSingle();
    if (error) throw error;
    const service = await EmailService.fromWorkspace(
      wsId,
      own ? undefined : { credentialWorkspaceId: ROOT_WORKSPACE_ID }
    );
    const result = await service.send({
      content: parentInviteContent(parentInviteUrl(wsId, token)),
      metadata: {
        entityId: guardianId,
        entityType: 'parent_portal_guardian',
        isInvite: true,
        templateType: 'parent-portal-invite',
        userId: actorId,
        wsId,
      },
      recipients: { to: [email] },
    });
    if (!result.success) {
      console.error('Failed to email parent invite', result.error);
    }
    return result.success;
  } catch (error) {
    console.error('Failed to email parent invite', error);
    return false;
  }
}
