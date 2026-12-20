import { financeReportSchema } from '@tuturuuu/internal-api/finance';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { z } from 'zod';

export const reportParams = z
  .object({
    reportCurrency: z.string().regex(/^[A-Z]{3}$/),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    includeOneOff: z.enum(['true', 'false']).default('false'),
    beforeAt: z.iso.datetime({ offset: true }).optional(),
    beforeId: z.guid().optional(),
  })
  .refine(({ beforeAt, beforeId }) => !!beforeAt === !!beforeId);

const rpcName = 'get_finance_overview_report_v2';
interface ReportClient {
  rpc(
    name: typeof rpcName,
    args: Record<string, unknown>
  ): PromiseLike<{
    data: unknown;
    error: { code?: string; message?: string } | null;
  }>;
}

export async function loadOverviewReport(
  client: TypedSupabaseClient,
  wsId: string,
  actorId: string,
  includeConfidential: boolean,
  params: z.infer<typeof reportParams>
) {
  const db = client.schema('private') as unknown as ReportClient;
  const { data, error } = await db.rpc(rpcName, {
    _ws_id: wsId,
    _actor_id: actorId,
    _include_confidential: includeConfidential,
    _currency: params.reportCurrency,
    _start_date: params.startDate,
    _end_date: params.endDate,
    _include_one_off: params.includeOneOff === 'true',
    _before_at: params.beforeAt ?? null,
    _before_id: params.beforeId ?? null,
  });
  if (error) {
    // A pre-migration server can serve the legacy chart. Never downgrade on
    // permission errors, incomplete data or a missing dependency inside the RPC.
    if (
      (error.code === 'PGRST202' || error.code === '42883') &&
      error.message?.includes(rpcName)
    )
      return null;
    throw new Error('Finance report unavailable');
  }
  const parsed = financeReportSchema.safeParse(data);
  if (!parsed.success) throw new Error('Invalid finance report');
  const report = parsed.data;
  if (
    report.currency !== params.reportCurrency ||
    report.included !== (params.includeOneOff === 'true') ||
    report.current.data.length !==
      1 + (Date.parse(params.endDate) - Date.parse(params.startDate)) / 86400000
  )
    throw new Error('Mismatched finance report');
  return report;
}
