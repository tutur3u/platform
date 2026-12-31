import { getFinanceRouteContext } from '@tuturuuu/apis/finance/request-access';
import { resolveFinanceRouteAuthContext } from '@tuturuuu/finance-core/route-auth';
import { NextResponse } from 'next/server';
import { readSchedules } from '../read-schedules';

interface Params {
  params: Promise<{ wsId: string }>;
}

export async function GET(request: Request, { params }: Params) {
  const { wsId } = await params;
  const access = await getFinanceRouteContext(
    request,
    wsId,
    await resolveFinanceRouteAuthContext(request)
  );

  if (access.response) {
    return access.response;
  }

  const { permissions } = access.context;
  const url = new URL(request.url);
  const daysAhead = Number.parseInt(
    url.searchParams.get('daysAhead') ?? '30',
    10
  );

  if (!permissions || permissions.withoutPermission('view_transactions')) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 403 });
  }

  const through = new Date();
  through.setUTCDate(
    through.getUTCDate() + (Number.isNaN(daysAhead) ? 30 : daysAhead)
  );
  if (
    !Number.isFinite(through.getTime()) ||
    through.getUTCFullYear() > 9999 ||
    through.getUTCFullYear() < 1
  ) {
    return NextResponse.json({ message: 'Invalid daysAhead' }, { status: 400 });
  }

  const rows = await readSchedules(
    access.context,
    through.toISOString().slice(0, 10)
  );
  if (!rows) {
    return NextResponse.json(
      { message: 'Failed to fetch upcoming recurring transactions' },
      { status: 500 }
    );
  }

  return NextResponse.json({
    upcomingTransactions: rows.map(
      ({ schedule, walletName, categoryName }) => ({
        id: schedule.id,
        name: schedule.name,
        amount: schedule.amount,
        currency: schedule.currency,
        frequency: schedule.frequency,
        next_occurrence: schedule.next_occurrence,
        wallet_name: walletName,
        category_name: categoryName,
      })
    ),
  });
}
