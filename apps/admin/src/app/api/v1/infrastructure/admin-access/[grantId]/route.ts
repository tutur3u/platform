import { connection, NextResponse } from 'next/server';
import { authorizeAdminAccessManager } from '@/lib/admin-access/manager';
import { revokeAdminAccess } from '@/lib/admin-access/store';

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ grantId: string }> }
) {
  await connection();
  const access = await authorizeAdminAccessManager(request);
  if (!access.ok) return access.response;

  const { grantId } = await params;
  if (!UUID.test(grantId)) {
    return NextResponse.json(
      { message: 'Not found' },
      { status: 404, headers: NO_STORE }
    );
  }

  try {
    const revoked = await revokeAdminAccess(access.user.id, grantId);
    if (!revoked) {
      return NextResponse.json(
        { message: 'No active grant to revoke' },
        { status: 404, headers: NO_STORE }
      );
    }
    return NextResponse.json(
      { id: revoked.id, revokedAt: revoked.revoked_at },
      { headers: NO_STORE }
    );
  } catch (error) {
    console.error('Failed to revoke admin access', error);
    return NextResponse.json(
      { message: 'Failed to revoke access' },
      { status: 500, headers: NO_STORE }
    );
  }
}
