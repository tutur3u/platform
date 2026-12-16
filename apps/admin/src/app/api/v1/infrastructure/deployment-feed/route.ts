import { NextResponse } from 'next/server';
import { authorizeAdminSection } from '@/lib/admin-access/gate';
import { getDeploymentFeed } from '@/lib/deployments-feed/feed.server';
import { authorizeInfrastructureViewer } from '../monitoring/blue-green/authorization';

// Read-only: the feed never writes to the coordinator, GitHub or Cloudflare.
export async function GET(request: Request) {
  const authorization = await authorizeAdminSection({
    mode: 'read',
    request,
    root: () => authorizeInfrastructureViewer(request),
    section: 'deployments',
  });
  if (!authorization.ok) return authorization.response;
  try {
    return NextResponse.json(
      await getDeploymentFeed(
        authorization.via === 'root'
          ? authorization.root.user.id
          : authorization.userId
      ),
      {
        headers: { 'Cache-Control': 'private, no-store' },
      }
    );
  } catch (error) {
    console.error('Failed to build the deployment feed:', error);
    return NextResponse.json(
      { message: 'Failed to read deployments' },
      { status: 500 }
    );
  }
}
