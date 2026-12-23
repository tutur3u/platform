import { getFinanceRouteContext } from '@tuturuuu/apis/finance/request-access';
import { resolveFinanceRouteAuthContext } from '@tuturuuu/finance-core/route-auth';
import { NextResponse } from 'next/server';
import { loadReportAmounts } from '@/lib/report-currency';
import { loadTransactionListEnrichment } from '../list-enrichment';
import {
  formatTransactionCursor,
  loadTransactionsAfter,
  parseTransactionCursor,
} from './page-cursor';

interface Params {
  params: Promise<{
    wsId: string;
  }>;
}

export async function GET(req: Request, { params }: Params) {
  try {
    const { wsId } = await params;
    const access = await getFinanceRouteContext(
      req,
      wsId,
      await resolveFinanceRouteAuthContext(req)
    );

    if (access.response) {
      return access.response;
    }

    const { normalizedWsId, permissions, sbAdmin, supabase, user } =
      access.context;
    if (permissions.withoutPermission('view_transactions')) {
      return NextResponse.json({ message: 'Unauthorized' }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);

    const cursor = searchParams.get('cursor');
    const limit = parseInt(searchParams.get('limit') || '20', 10);
    const q = searchParams.get('q');
    const userIds = searchParams.getAll('userIds');
    const categoryIds = searchParams.getAll('categoryIds');
    const walletIds = searchParams.getAll('walletIds');
    const tagIds = searchParams.getAll('tagIds');
    const walletId = searchParams.get('walletId'); // For single wallet view
    const transactionType = searchParams.get('transactionType');
    const startDate = searchParams.get('start');
    const endDate = searchParams.get('end');

    const after = cursor ? parseTransactionCursor(cursor) : undefined;
    if (after === null) {
      return NextResponse.json({ message: 'Invalid cursor' }, { status: 400 });
    }

    // Combine wallet filters
    const finalWalletIds =
      walletIds.length > 0 ? walletIds : walletId ? [walletId] : undefined;

    const filters = {
      p_ws_id: normalizedWsId,
      p_user_id: user.id,
      p_wallet_ids: finalWalletIds,
      p_category_ids: categoryIds.length > 0 ? categoryIds : undefined,
      p_creator_ids: userIds.length > 0 ? userIds : undefined,
      p_tag_ids: tagIds.length > 0 ? tagIds : undefined,
      p_transaction_type:
        transactionType === 'income' || transactionType === 'expense'
          ? transactionType
          : undefined,
      p_search_query: q || undefined,
      p_start_date: startDate || undefined,
      p_end_date: endDate || undefined,
      p_limit: limit + 1, // Fetch one extra to check for more
    };
    const nextPage = after?.id
      ? await loadTransactionsAfter(sbAdmin, filters, {
          ...after,
          id: after.id,
        })
      : null;
    const { data, error } =
      nextPage ??
      (await supabase.rpc('get_wallet_transactions_with_permissions', {
        ...filters,
        p_order_by: 'taken_at',
        p_order_direction: 'DESC',
        p_cursor_taken_at: after?.takenAt,
        p_cursor_created_at: after?.createdAt,
        p_include_count: false, // Don't need total count for infinite scroll
      }));

    if (error) throw error;

    // Check if there are more results
    const hasMore = (data || []).length > limit;
    const rawTransactions = (data || []).slice(0, limit);
    const transactionIds = rawTransactions.map((t) => t.id);
    const [enrichmentByTransactionId, toReportAmount] = await Promise.all([
      loadTransactionListEnrichment({
        normalizedWsId,
        route: 'transactions/infinite',
        sbAdmin,
        supabase,
        transactionIds,
        userId: user.id,
      }),
      loadReportAmounts(
        sbAdmin,
        normalizedWsId,
        transactionIds,
        finalWalletIds
      ),
    ]);

    const transactions = rawTransactions.map((t) => ({
      ...t,
      ...toReportAmount(t),
      wallet: t.wallet_name,
      wallet_currency:
        enrichmentByTransactionId.get(t.id)?.wallet_currency || undefined,
      wallet_icon:
        enrichmentByTransactionId.get(t.id)?.wallet_icon || undefined,
      wallet_image_src:
        enrichmentByTransactionId.get(t.id)?.wallet_image_src || undefined,
      category: t.category_name,
      category_icon: t.category_icon,
      category_color: t.category_color,
      user: {
        full_name: t.creator_full_name,
        email: t.creator_email,
        avatar_url: t.creator_avatar_url,
      },
      tags: enrichmentByTransactionId.get(t.id)?.tags || [],
      transfer: enrichmentByTransactionId.get(t.id)?.transfer,
      source: enrichmentByTransactionId.get(t.id)?.source,
    }));

    // Generate next cursor
    const lastItem = rawTransactions.at(-1);
    const nextCursor =
      hasMore && lastItem ? formatTransactionCursor(lastItem) : null;

    return NextResponse.json({
      data: transactions,
      nextCursor,
      hasMore,
    });
  } catch (error) {
    console.error('Error fetching transactions', { error });
    return NextResponse.json(
      {
        message:
          error instanceof Error
            ? error.message
            : 'Failed to fetch transactions',
      },
      { status: 500 }
    );
  }
}
