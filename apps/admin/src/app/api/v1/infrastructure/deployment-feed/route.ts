import { NextResponse } from 'next/server';
import { authorizeAdminSection } from '@/lib/admin-access/gate';
import { feedPage } from '@/lib/deployments-feed/feed-page';
import { getDeploymentFeed } from '@/lib/deployments-feed/feed.server';
import { feedTiming } from '@/lib/deployments-feed/initial-feed';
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
    const feed = await getDeploymentFeed(
      authorization.via === 'root'
        ? authorization.root.user.id
        : authorization.userId
    );
    // Only authorized viewers reach this point; the value holds provider
    // names and durations, nothing else.
    const timing = feedTiming(feed);
    return NextResponse.json(
      feedPage(feed, new URL(request.url).searchParams, Date.now()),
      {
        headers: {
          'Cache-Control': 'private, no-store',
          ...(timing && { 'Server-Timing': timing }),
        },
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
