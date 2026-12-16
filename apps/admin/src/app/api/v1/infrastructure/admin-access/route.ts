import { connection, NextResponse } from 'next/server';
import { parseAdminAccessGrantInput } from '@/lib/admin-access/grant-input';
import { sendAdminAccessInvite } from '@/lib/admin-access/invite';
import {
  authorizeAdminAccessChange,
  authorizeAdminAccessManager,
  lookupAccountEmails,
} from '@/lib/admin-access/manager';
import {
  grantAdminAccess,
  recordAdminAccessEvent,
} from '@/lib/admin-access/store';
import {
  loadAdminAccessGrantViews,
  toAdminAccessGrantView,
} from '@/lib/admin-access/views';

const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request) {
  await connection();
  const access = await authorizeAdminAccessManager(request);
  if (!access.ok) return access.response;

  try {
    return NextResponse.json(await loadAdminAccessGrantViews(), {
      headers: NO_STORE,
    });
  } catch (error) {
    console.error('Failed to list admin access grants', error);
    return NextResponse.json(
      { message: 'Failed to load access grants' },
      { status: 500, headers: NO_STORE }
    );
  }
}

export async function POST(request: Request) {
  await connection();
  const access = await authorizeAdminAccessChange(request);
  if (!access.ok) return access.response;

  const body = await request.json().catch(() => null);
  const parsed = parseAdminAccessGrantInput(body);
  if (!parsed.ok) {
    return NextResponse.json(
      { error: parsed.error, message: 'Invalid access grant' },
      { status: 400, headers: NO_STORE }
    );
  }
  const input = parsed.value;

  const { data, error } = await grantAdminAccess({
    actorId: access.user.id,
    canWrite: input.canWrite,
    email: input.email,
    expiresAt: input.expiresAt,
    note: input.note,
    role: input.role,
    sections: input.sections,
  });
  if (error || !data) {
    if (error?.code === '23505') {
      return NextResponse.json(
        {
          error: 'already_granted',
          message: 'This person already has access; revoke it first',
        },
        { status: 409, headers: NO_STORE }
      );
    }
    console.error('Failed to grant admin access', error);
    return NextResponse.json(
      { message: 'Failed to grant access' },
      { status: 500, headers: NO_STORE }
    );
  }

  let invite: 'sent' | 'blocked' | 'failed' | 'skipped' = 'skipped';
  if (input.sendInvite) {
    invite = await sendAdminAccessInvite({
      canWrite: data.can_write,
      email: data.email,
      expiresAt: data.expires_at,
      grantId: data.id,
      sections: input.sections,
    });
    await recordAdminAccessEvent({
      action: 'invite_sent',
      actorId: access.user.id,
      details: { outcome: invite },
      grantId: data.id,
    });
  }

  const emails = await lookupAccountEmails([data.granted_by]);
  return NextResponse.json(
    { grant: toAdminAccessGrantView(data, emails), invite },
    { status: 201, headers: NO_STORE }
  );
}
