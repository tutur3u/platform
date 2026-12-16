import { NextResponse } from 'next/server';
import { authorizeAdminSection } from '@/lib/admin-access/gate';
import { getDeploymentFeed } from '@/lib/deployments-feed/feed.server';
import {
  buildTimelinePage,
  parseTimelineQuery,
} from '@/lib/deployments-feed/timeline';
import { authorizeInfrastructureViewer } from '../monitoring/blue-green/authorization';

// Read-only: one page of the timeline, built from the shared feed snapshot.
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
    const query = parseTimelineQuery(new URL(request.url).searchParams);
    return NextResponse.json(buildTimelinePage(feed, query, Date.now()), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    console.error('Failed to build the deployment timeline:', error);
    return NextResponse.json(
      { message: 'Failed to read deployments' },
      { status: 500 }
    );
  }
}
