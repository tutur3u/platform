import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { type NextRequest, NextResponse } from 'next/server';
import {
  hideCronHeaderValues,
  parseWorkspaceCronJobRequest,
} from '@/lib/managed-cron/workspace-jobs';

interface Params {
  params: Promise<{
    wsId: string;
  }>;
}

/** The same permission as the Cron pages. */
async function authorize(request: Request, rawWsId: string) {
  const permissions = await getPermissions({
    wsId: rawWsId,
    request: request as NextRequest,
  });
  if (!permissions) {
    return {
      ok: false as const,
      response: NextResponse.json({ message: 'Not found' }, { status: 404 }),
    };
  }
  if (permissions.withoutPermission('ai_lab')) {
    return {
      ok: false as const,
      response: NextResponse.json({ message: 'Forbidden' }, { status: 403 }),
    };
  }
  return {
    ok: true as const,
    canUseSecrets: permissions.containsPermission('manage_workspace_secrets'),
    sbAdmin: await createAdminClient(),
    wsId: permissions.wsId,
  };
}

export async function GET(req: Request, { params }: Params) {
  const access = await authorize(req, (await params).wsId);
  if (!access.ok) return access.response;

  const { data, error } = await access.sbAdmin
    .from('workspace_cron_jobs')
    .select('*')
    .eq('ws_id', access.wsId)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Error fetching workspace cron jobs', error);
    return NextResponse.json(
      { message: 'Error fetching workspace cron jobs' },
      { status: 500 }
    );
  }

  return NextResponse.json(data.map(hideCronHeaderValues));
}

export async function POST(req: Request, { params }: Params) {
  const access = await authorize(req, (await params).wsId);
  if (!access.ok) return access.response;

  const parsed = await parseWorkspaceCronJobRequest(req, access);
  if (!parsed.ok) return parsed.response;

  const { error } = await (
    access.sbAdmin.from('workspace_cron_jobs') as any
  ).insert({
    ...parsed.payload,
    ws_id: access.wsId,
  });

  if (error) {
    console.error('Error creating workspace cron job', error);
    return NextResponse.json(
      { message: 'Error creating workspace cron job' },
      { status: 500 }
    );
  }

  return NextResponse.json({ message: 'success' });
}
