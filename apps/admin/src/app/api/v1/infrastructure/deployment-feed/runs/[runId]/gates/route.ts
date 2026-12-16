import { NextResponse } from 'next/server';
import { authorizeAdminSection } from '@/lib/admin-access/gate';
import { getDeploymentRunGates } from '@/lib/deployments-feed/feed.server';
import { authorizeInfrastructureViewer } from '../../../../monitoring/blue-green/authorization';

const RUN_ID = /^[1-9][0-9]{0,15}$/;

export async function GET(
  request: Request,
  { params }: { params: Promise<{ runId: string }> }
) {
  const authorization = await authorizeAdminSection({
    mode: 'read',
    request,
    root: () => authorizeInfrastructureViewer(request),
    section: 'deployments',
  });
  if (!authorization.ok) return authorization.response;
  const { runId } = await params;
  const id = RUN_ID.test(runId) ? Number(runId) : Number.NaN;
  if (!Number.isSafeInteger(id))
    return NextResponse.json({ message: 'Not found' }, { status: 404 });
  return NextResponse.json(await getDeploymentRunGates(id), {
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
