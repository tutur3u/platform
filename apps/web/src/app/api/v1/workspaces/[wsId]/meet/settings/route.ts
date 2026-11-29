import {
  readWorkspaceMeetSettings,
  writeWorkspaceMeetSettings,
} from '@tuturuuu/meet-core/features/workspace-settings/server';
import { workspaceMeetSettingsUpdateSchema } from '@tuturuuu/meet-core/features/workspace-settings/settings';
import { connection, NextResponse } from 'next/server';
import { resolveWorkspaceRouteAccess } from '@/lib/workspace-route-access';

/**
 * Workspace-wide Meet defaults: room presets for every meeting in the
 * workspace and whether room Mira may be turned on. Only workspace settings
 * managers read or change them. A meeting's host still changes any preset
 * in a call; those choices win over the workspace defaults.
 */
interface Params {
  params: Promise<{ wsId: string }>;
}

const MAX_BODY_BYTES = 4096;

async function access(req: Request, params: Params['params']) {
  const { wsId } = await params;
  return resolveWorkspaceRouteAccess(req, wsId, ['manage_workspace_settings']);
}

export async function GET(req: Request, { params }: Params) {
  await connection();
  const result = await access(req, params);
  if (!result.ok) return result.response;
  try {
    return NextResponse.json(
      await readWorkspaceMeetSettings(result.permissions.wsId),
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    console.error('Failed to read workspace Meet defaults', error);
    return NextResponse.json(
      { message: 'Meeting defaults are unavailable' },
      { status: 500 }
    );
  }
}

export async function PUT(req: Request, { params }: Params) {
  const result = await access(req, params);
  if (!result.ok) return result.response;
  const userId = result.user?.id;
  if (!userId)
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  const raw = await req.text().catch(() => '');
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES)
    return NextResponse.json({ message: 'Payload too large' }, { status: 413 });
  let body: unknown = null;
  try {
    body = JSON.parse(raw);
  } catch {
    body = null;
  }
  const parsed = workspaceMeetSettingsUpdateSchema.safeParse(body);
  if (!parsed.success)
    return NextResponse.json({ message: 'Invalid request' }, { status: 400 });
  try {
    return NextResponse.json(
      await writeWorkspaceMeetSettings(
        result.permissions.wsId,
        parsed.data,
        userId
      ),
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    console.error('Failed to save workspace Meet defaults', error);
    return NextResponse.json(
      { message: 'Meeting defaults could not be saved' },
      { status: 500 }
    );
  }
}
