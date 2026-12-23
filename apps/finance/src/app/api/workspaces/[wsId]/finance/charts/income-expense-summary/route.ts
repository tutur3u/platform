import { MAX_COLOR_LENGTH } from '@tuturuuu/utils/constants';
import { isValidTimezone } from '@tuturuuu/utils/timezone';
import dayjs from 'dayjs';
import timezonePlugin from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  MAX_FINANCE_DAILY_DATE_RANGE_DAYS,
  MAX_FINANCE_EXTENDED_DATE_RANGE_DAYS,
  validateFinanceDateRange,
} from '../../date-range';
import { requireFinanceStatsAccess } from '../access';

dayjs.extend(utc);
dayjs.extend(timezonePlugin);

const pointSchema = z.object({
  period: z.string(),
  total_expense: z.coerce.number().default(0),
  total_income: z.coerce.number().default(0),
});

const rpcResponseSchema = z.object({
  average_expense: z.coerce.number().default(0),
  average_income: z.coerce.number().default(0),
  closing_balance: z.coerce.number().default(0),
  currency: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  data: z.array(pointSchema).default([]),
  is_estimated: z.boolean().optional(),
  net_total: z.coerce.number().default(0),
  opening_balance: z.coerce.number().default(0),
  total_expense: z.coerce.number().default(0),
  total_income: z.coerce.number().default(0),
});

const querySchema = z.object({
  startDate: z.string().max(MAX_COLOR_LENGTH).optional().nullable(),
  endDate: z.string().max(MAX_COLOR_LENGTH).optional().nullable(),
  includeConfidential: z
    .enum(['true', 'false'])
    .optional()
    .default('true')
    .transform((v) => v === 'true'),
  interval: z.enum(['daily', 'monthly']).default('daily'),
  timezone: z
    .string()
    .max(MAX_COLOR_LENGTH)
    .refine(isValidTimezone)
    .optional()
    .catch(undefined),
});

interface Params {
  params: Promise<{
    wsId: string;
  }>;
}

type SummaryArgs = {
  _actor_id: string;
  _end_date?: string;
  _interval: 'daily' | 'monthly';
  _start_date?: string;
  _ws_id: string;
  include_confidential: boolean;
};

type IncomeExpenseSummaryPrivateClient = {
  schema(schema: 'private'): {
    rpc(
      fn:
        | 'get_income_expense_chart_summary'
        | 'get_income_expense_chart_summary_v2',
      args: SummaryArgs & { _timezone?: string }
    ): Promise<{
      data: unknown;
      error: { code?: string; message?: string } | null;
    }>;
  };
};

/** The calendar date a client asked for, as `YYYY-MM-DD`. */
function toCalendarDate(value: string | null | undefined, timezone: string) {
  const text = value?.trim();
  if (!text) return undefined;
  return z.iso.date().safeParse(text).success
    ? text
    : dayjs(text).tz(timezone).format('YYYY-MM-DD');
}

export async function GET(
  req: Request,
  { params }: Params
): Promise<NextResponse> {
  try {
    const { wsId } = await params;
    const { searchParams } = new URL(req.url);

    const parsed = querySchema.safeParse({
      startDate: searchParams.get('startDate'),
      endDate: searchParams.get('endDate'),
      includeConfidential: searchParams.get('includeConfidential') ?? undefined,
      interval: searchParams.get('interval') ?? undefined,
      timezone: searchParams.get('timezone') ?? undefined,
    });

    if (!parsed.success) {
      return NextResponse.json(
        { message: 'Invalid query parameters' },
        { status: 400 }
      );
    }

    const { startDate, endDate, includeConfidential, interval, timezone } =
      parsed.data;
    const dateRangeValidation = validateFinanceDateRange({
      endDate,
      maxDays:
        interval === 'daily'
          ? MAX_FINANCE_DAILY_DATE_RANGE_DAYS
          : MAX_FINANCE_EXTENDED_DATE_RANGE_DAYS,
      startDate,
    });

    if (!dateRangeValidation.ok) {
      return NextResponse.json(
        { message: dateRangeValidation.message },
        { status: 400 }
      );
    }

    const access = await requireFinanceStatsAccess(req, wsId);
    if (access.response) return access.response;
    const { normalizedWsId, sbAdmin, user } = access.context;

    const db = (sbAdmin as unknown as IncomeExpenseSummaryPrivateClient).schema(
      'private'
    );
    const args: SummaryArgs = {
      _actor_id: user.id,
      _ws_id: normalizedWsId,
      _start_date: toCalendarDate(startDate, timezone ?? 'UTC'),
      _end_date: toCalendarDate(endDate, timezone ?? 'UTC'),
      include_confidential: includeConfidential,
      _interval: interval,
    };
    let { data, error } = await db.rpc('get_income_expense_chart_summary_v2', {
      ...args,
      _timezone: timezone,
    });
    // A database without the local-day version still groups by UTC day.
    if (
      error?.code === 'PGRST202' &&
      error.message?.includes('get_income_expense_chart_summary_v2')
    )
      ({ data, error } = await db.rpc(
        'get_income_expense_chart_summary',
        args
      ));

    if (error) throw error;

    return NextResponse.json(rpcResponseSchema.parse(data ?? {}));
  } catch (error) {
    console.error('Error fetching income expense chart summary', {
      error,
    });
    return NextResponse.json(
      {
        message:
          'Internal server error while fetching income expense chart summary',
      },
      { status: 500 }
    );
  }
}
