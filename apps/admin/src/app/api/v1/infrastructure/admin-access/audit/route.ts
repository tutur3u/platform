import { connection, NextResponse } from 'next/server';
import { authorizeAdminSection } from '@/lib/admin-access/gate';
import { authorizeAdminAccessManager } from '@/lib/admin-access/manager';
import { loadAdminAccessAuditPage } from '@/lib/admin-access/views';

const NO_STORE = { 'Cache-Control': 'private, no-store' };

// Readable by access managers and by grantees holding the audit_logs section.
export async function GET(request: Request) {
  await connection();
  const access = await authorizeAdminSection({
    mode: 'read',
    request,
    root: () => authorizeAdminAccessManager(request),
    section: 'audit_logs',
  });
  if (!access.ok) return access.response;

  const before = Number(new URL(request.url).searchParams.get('before'));
  try {
    return NextResponse.json(
      await loadAdminAccessAuditPage(
        Number.isSafeInteger(before) && before > 0 ? before : undefined
      ),
      { headers: NO_STORE }
    );
  } catch (error) {
    console.error('Failed to list admin access audit', error);
    return NextResponse.json(
      { message: 'Failed to load the access audit log' },
      { status: 500, headers: NO_STORE }
    );
  }
}
