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
    jobId: string;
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
  const { jobId, wsId } = await params;
  const access = await authorize(req, wsId);
  if (!access.ok) return access.response;

  const { data, error } = await access.sbAdmin
    .from('workspace_cron_jobs')
    .select('*')
    .eq('id', jobId)
    .eq('ws_id', access.wsId)
    .single();

  if (error) {
    console.error('Error fetching workspace cron job', error);
    return NextResponse.json(
      { message: 'Error fetching workspace cron job' },
      { status: 500 }
    );
  }

  return NextResponse.json(hideCronHeaderValues(data));
}

export async function PUT(req: Request, { params }: Params) {
  const { jobId, wsId } = await params;
  const access = await authorize(req, wsId);
  if (!access.ok) return access.response;

  const { data: stored, error: storedError } = await access.sbAdmin
    .from('workspace_cron_jobs')
    .select('endpoint_url, headers_config')
    .eq('id', jobId)
    .eq('ws_id', access.wsId)
    .maybeSingle();

  if (storedError) {
    console.error('Error fetching workspace cron job', storedError);
    return NextResponse.json(
      { message: 'Error updating workspace cron job' },
      { status: 500 }
    );
  }
  if (!stored) {
    return NextResponse.json(
      { message: 'Cron job not found' },
      { status: 404 }
    );
  }

  const parsed = await parseWorkspaceCronJobRequest(req, {
    canUseSecrets: access.canUseSecrets,
    stored,
  });
  if (!parsed.ok) return parsed.response;

  const { error } = await (access.sbAdmin.from('workspace_cron_jobs') as any)
    .update(parsed.payload)
    .eq('id', jobId)
    .eq('ws_id', access.wsId);

  if (error) {
    console.error('Error updating workspace cron job', error);
    return NextResponse.json(
      { message: 'Error updating workspace cron job' },
      { status: 500 }
    );
  }

  return NextResponse.json({ message: 'success' });
}

export async function DELETE(req: Request, { params }: Params) {
  const { jobId, wsId } = await params;
  const access = await authorize(req, wsId);
  if (!access.ok) return access.response;

  const { error } = await access.sbAdmin
    .from('workspace_cron_jobs')
    .delete()
    .eq('id', jobId)
    .eq('ws_id', access.wsId);

  if (error) {
    console.error('Error deleting workspace cron job', error);
    return NextResponse.json(
      { message: 'Error deleting workspace cron job' },
      { status: 500 }
    );
  }

  return NextResponse.json({ message: 'success' });
}
