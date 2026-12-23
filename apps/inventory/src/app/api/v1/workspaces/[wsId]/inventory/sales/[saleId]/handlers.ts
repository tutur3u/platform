import { refuseInvoiceCurrencyChange } from '@tuturuuu/apis/finance/invoices/currency-change';
import {
  type LinkedTransactionContext,
  validateLinkedTransactionAccess,
} from '@tuturuuu/apis/finance/transfers/linked-transaction-access';
import { getInventoryActorContext } from '@tuturuuu/inventory-core/actor';
import {
  createInventoryAuditLog,
  diffInventoryAuditFields,
} from '@tuturuuu/inventory-core/audit';
import { authorizeInventoryWorkspace } from '@tuturuuu/inventory-core/commerce/auth';
import { safelyRevalidateWorkspaceStorefronts } from '@tuturuuu/inventory-core/commerce/public-storefront';
import {
  canDeleteInventorySales,
  canUpdateInventorySales,
  canViewInventorySales,
} from '@tuturuuu/inventory-core/permissions';
import { getSalesPeriodAssignments } from '@tuturuuu/inventory-core/sales-periods';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  checkOtherInvoices,
  type FinanceDeleteFailure,
  invoiceDeleteFailure,
} from '@tuturuuu/utils/finance/safe-delete';
import { NextResponse } from 'next/server';
import {
  type BuildUpdatedInvoiceProductsResult,
  buildUpdatedInvoiceProducts,
  loadSale,
  loadSaleTransactionIds,
  makeSaleLineKey,
  normalizeSaleDetail,
  resolveInventorySaleCategoryId,
  syncInvoiceTransaction,
} from './queries';
import { type Params, type SaleInvoiceRow, UpdateSaleSchema } from './types';

export async function handleGetSale(req: Request, { params }: Params) {
  const { wsId: id, saleId } = await params;
  const authorization = await authorizeInventoryWorkspace(req, id);
  if (!authorization.ok) return authorization.response;

  const sbAdmin = await createAdminClient();
  const { permissions, wsId } = authorization.value;

  if (!canViewInventorySales(permissions)) {
    return NextResponse.json({ message: 'Forbidden' }, { status: 403 });
  }

  const { data, error } = await loadSale(sbAdmin, wsId, saleId);

  if (error) {
    console.error('Error fetching inventory sale detail', error);
    return NextResponse.json(
      { message: 'Failed to fetch inventory sale detail' },
      { status: 500 }
    );
  }

  if (!data) {
    return NextResponse.json({ message: 'Sale not found' }, { status: 404 });
  }

  const normalized = normalizeSaleDetail(data);
  const assignments = await getSalesPeriodAssignments({
    sales: [{ id: saleId, source: 'finance_invoice' }],
    sbAdmin,
    wsId,
  });
  return NextResponse.json({
    data: {
      ...normalized,
      period: assignments.get(`finance_invoice:${saleId}`) ?? null,
    },
  });
}

const refuseDelete = ({ code, message, status }: FinanceDeleteFailure) =>
  NextResponse.json({ code, message }, { status });

// Changing or deleting a sale does the same to its payment. When that payment is
// one side of a transfer, the other wallet changes too.
async function validateSaleTransfer(
  context: LinkedTransactionContext,
  sale: SaleInvoiceRow,
  saleId: string,
  action: 'update' | 'delete'
) {
  const transactionIds = await loadSaleTransactionIds(
    context.sbAdmin,
    sale,
    saleId
  );
  if (!transactionIds) {
    return NextResponse.json(
      { message: 'Failed to check the sale payment' },
      { status: 500 }
    );
  }
  return validateLinkedTransactionAccess(context, transactionIds, action);
}

export async function handlePutSale(req: Request, { params }: Params) {
  const { wsId: id, saleId } = await params;
  const authorization = await authorizeInventoryWorkspace(req, id);
  if (!authorization.ok) return authorization.response;

  const sbAdmin = await createAdminClient();
  const { permissions, userId, wsId } = authorization.value;

  if (!canUpdateInventorySales(permissions)) {
    return NextResponse.json({ message: 'Forbidden' }, { status: 403 });
  }

  const parsed = UpdateSaleSchema.safeParse(await req.json());

  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid request body', errors: parsed.error.issues },
      { status: 400 }
    );
  }

  const { data: existing, error: loadError } = await loadSale(
    sbAdmin,
    wsId,
    saleId
  );

  if (loadError) {
    console.error('Error loading inventory sale detail', loadError);
    return NextResponse.json(
      { message: 'Failed to fetch inventory sale detail' },
      { status: 500 }
    );
  }

  if (!existing) {
    return NextResponse.json({ message: 'Sale not found' }, { status: 404 });
  }

  const deniedTransfer = await validateSaleTransfer(
    { normalizedWsId: wsId, permissions, sbAdmin, user: { id: userId } },
    existing,
    saleId,
    'update'
  );
  if (deniedTransfer) return deniedTransfer;

  const payload = parsed.data;

  const before = normalizeSaleDetail(existing);
  const actor = await getInventoryActorContext(req, wsId);
  const nextWalletId =
    'wallet_id' in payload ? payload.wallet_id : existing.wallet_id;

  if (!nextWalletId) {
    return NextResponse.json(
      { message: 'Wallet is required for inventory sales' },
      { status: 400 }
    );
  }

  const { data: wallet, error: walletError } = await sbAdmin
    .schema('private')
    .from('workspace_wallets')
    .select('id')
    .eq('id', nextWalletId)
    .eq('ws_id', wsId)
    .maybeSingle();

  if (walletError) {
    return NextResponse.json(
      { message: 'Failed to validate wallet' },
      { status: 500 }
    );
  }

  if (!wallet) {
    return NextResponse.json({ message: 'Invalid wallet' }, { status: 400 });
  }

  const deniedCurrency = await refuseInvoiceCurrencyChange({
    currentWalletId: existing.wallet_id,
    sbAdmin,
    walletId: nextWalletId,
    wsId,
  });
  if (deniedCurrency) return deniedCurrency;

  let nextCategoryId =
    'category_id' in payload ? (payload.category_id ?? null) : null;
  let nextPaidAmount = existing.paid_amount;

  if (payload.products) {
    let builtProducts: BuildUpdatedInvoiceProductsResult;
    try {
      builtProducts = await buildUpdatedInvoiceProducts(
        sbAdmin,
        wsId,
        payload.products,
        saleId
      );
    } catch (error) {
      console.error('Error validating updated inventory sale products', error);
      return NextResponse.json(
        {
          message:
            error instanceof Error
              ? error.message
              : 'Failed to update sale products',
        },
        { status: 500 }
      );
    }

    if ('errorResponse' in builtProducts) {
      return builtProducts.errorResponse;
    }

    const categoryResolution = await resolveInventorySaleCategoryId(
      sbAdmin,
      wsId,
      nextCategoryId,
      existing.category_id,
      builtProducts.productIds
    );

    if ('errorResponse' in categoryResolution) {
      return categoryResolution.errorResponse;
    }

    nextCategoryId = categoryResolution.categoryId ?? null;
    nextPaidAmount = builtProducts.totalPaidAmount;

    const previousAmounts = new Map<string, number>();
    for (const line of before.lines) {
      if (!line.product_id) continue;
      const lineKey = makeSaleLineKey({
        productId: line.product_id,
        unitId: line.unit_id,
        warehouseId: line.warehouse_id,
      });
      previousAmounts.set(
        lineKey,
        (previousAmounts.get(lineKey) ?? 0) + line.quantity
      );
    }

    const nextAmounts = new Map<string, number>();
    for (const line of builtProducts.invoiceProducts) {
      nextAmounts.set(
        makeSaleLineKey({
          productId: line.product_id,
          unitId: line.unit_id,
          warehouseId: line.warehouse_id,
        }),
        (nextAmounts.get(
          makeSaleLineKey({
            productId: line.product_id,
            unitId: line.unit_id,
            warehouseId: line.warehouse_id,
          })
        ) ?? 0) + Number(line.amount ?? 0)
      );
    }

    const stockCreatorId = actor.workspaceUserId ?? existing.creator_id ?? null;
    if (!stockCreatorId) {
      return NextResponse.json(
        { message: 'Failed to resolve inventory actor' },
        { status: 500 }
      );
    }

    const stockAdjustments = [
      ...new Set([...previousAmounts.keys(), ...nextAmounts.keys()]),
    ].flatMap((key) => {
      const [productId = '', unitId = '', warehouseId = ''] = key.split('|');
      const delta =
        (previousAmounts.get(key) ?? 0) - (nextAmounts.get(key) ?? 0);

      if (!productId || !unitId || !warehouseId || delta === 0) {
        return [];
      }

      return [
        {
          product_id: productId,
          unit_id: unitId,
          warehouse_id: warehouseId,
          amount: delta,
        },
      ];
    });

    if (stockAdjustments.length > 0) {
      const { error: stockError } = await sbAdmin
        .from('product_stock_changes')
        .insert(
          stockAdjustments.map((entry) => ({
            product_id: entry.product_id,
            unit_id: entry.unit_id,
            warehouse_id: entry.warehouse_id,
            amount: entry.amount,
            creator_id: stockCreatorId,
            beneficiary_id: null,
          }))
        );

      if (stockError) {
        console.error('Error reconciling product stock changes', stockError);
        return NextResponse.json(
          { message: 'Failed to reconcile inventory stock' },
          { status: 500 }
        );
      }
    }

    const { error: lineDeleteError } = await sbAdmin
      .from('finance_invoice_products')
      .delete()
      .eq('invoice_id', saleId);

    if (lineDeleteError) {
      console.error('Error deleting sale line items', lineDeleteError);
      return NextResponse.json(
        { message: 'Failed to update sale line items' },
        { status: 500 }
      );
    }

    const { error: lineInsertError } = await sbAdmin
      .from('finance_invoice_products')
      .insert(builtProducts.invoiceProducts);

    if (lineInsertError) {
      console.error('Error inserting sale line items', lineInsertError);
      return NextResponse.json(
        { message: 'Failed to update sale line items' },
        { status: 500 }
      );
    }
  } else {
    const categoryResolution = await resolveInventorySaleCategoryId(
      sbAdmin,
      wsId,
      nextCategoryId,
      existing.category_id,
      []
    );

    if ('errorResponse' in categoryResolution) {
      return categoryResolution.errorResponse;
    }

    nextCategoryId = categoryResolution.categoryId ?? null;
  }

  const nextNotice =
    'notice' in payload ? (payload.notice ?? null) : existing.notice;
  const nextNote = 'note' in payload ? (payload.note ?? null) : existing.note;

  const { error: updateError } = await sbAdmin
    .from('finance_invoices')
    .update({
      notice: nextNotice,
      note: nextNote,
      wallet_id: nextWalletId,
      category_id: nextCategoryId,
      price: nextPaidAmount,
      total_diff: 0,
      paid_amount: nextPaidAmount,
    })
    .eq('id', saleId)
    .eq('ws_id', wsId);

  if (updateError) {
    console.error('Error updating inventory sale', updateError);
    return NextResponse.json(
      { message: 'Failed to update inventory sale' },
      { status: 500 }
    );
  }

  try {
    await syncInvoiceTransaction(sbAdmin, {
      sale: existing,
      saleId,
      walletId: nextWalletId,
      categoryId: nextCategoryId ?? '',
      paidAmount: nextPaidAmount,
      notice: nextNotice,
      actor,
    });
  } catch (error) {
    console.error('Error syncing linked finance transaction', error);
    return NextResponse.json(
      {
        message:
          error instanceof Error
            ? error.message
            : 'Failed to sync linked finance transaction',
      },
      { status: 500 }
    );
  }

  const { data: updated, error: reloadError } = await loadSale(
    sbAdmin,
    wsId,
    saleId
  );

  if (reloadError) {
    console.error('Error reloading inventory sale detail', reloadError);
    return NextResponse.json(
      { message: 'Failed to reload inventory sale detail' },
      { status: 500 }
    );
  }

  if (!updated) {
    return NextResponse.json({ message: 'Sale not found' }, { status: 404 });
  }

  const after = normalizeSaleDetail(updated);

  await createInventoryAuditLog(sbAdmin, {
    wsId,
    eventKind: 'updated',
    entityKind: 'sale',
    entityId: saleId,
    entityLabel: (after.notice?.trim().length ?? 0) > 0 ? after.notice : saleId,
    summary:
      (after.notice?.trim().length ?? 0) > 0
        ? `Updated sale ${after.notice!.trim()}`
        : `Updated sale ${saleId}`,
    changedFields: diffInventoryAuditFields(before, after),
    before,
    after,
    actor,
  });

  if (payload.products) {
    await safelyRevalidateWorkspaceStorefronts(wsId);
  }

  return NextResponse.json({ data: after });
}

export async function handleDeleteSale(req: Request, { params }: Params) {
  const { wsId: id, saleId } = await params;
  const authorization = await authorizeInventoryWorkspace(req, id);
  if (!authorization.ok) return authorization.response;

  const sbAdmin = await createAdminClient();
  const { permissions, userId, wsId } = authorization.value;

  if (!canDeleteInventorySales(permissions)) {
    return NextResponse.json({ message: 'Forbidden' }, { status: 403 });
  }

  const { data: existing, error: loadError } = await loadSale(
    sbAdmin,
    wsId,
    saleId
  );

  if (loadError) {
    console.error('Error loading inventory sale detail', loadError);
    return NextResponse.json(
      { message: 'Failed to fetch inventory sale detail' },
      { status: 500 }
    );
  }

  if (!existing) {
    return NextResponse.json({ message: 'Sale not found' }, { status: 404 });
  }

  const deniedTransfer = await validateSaleTransfer(
    { normalizedWsId: wsId, permissions, sbAdmin, user: { id: userId } },
    existing,
    saleId,
    'delete'
  );
  if (deniedTransfer) return deniedTransfer;

  const before = normalizeSaleDetail(existing);
  const actor = await getInventoryActorContext(req, wsId);
  const actorWorkspaceUserId = actor.workspaceUserId;

  if (!actorWorkspaceUserId) {
    return NextResponse.json(
      { message: 'Failed to resolve inventory actor' },
      { status: 500 }
    );
  }

  const otherInvoice = await checkOtherInvoices(sbAdmin, saleId);
  if (otherInvoice) return refuseDelete(otherInvoice);

  // One statement, so a refused delete changes nothing. The database removes the
  // lines, promotions and payment with the invoice and puts the stock back.
  const { data: deleted, error: invoiceError } = await sbAdmin
    .from('finance_invoices')
    .delete()
    .eq('id', saleId)
    .eq('ws_id', wsId)
    .select('id');

  if (invoiceError) {
    console.error('Error deleting inventory sale invoice', invoiceError);
    return refuseDelete(invoiceDeleteFailure(invoiceError));
  }

  // Another request deleted it in the meantime and recorded it.
  if (deleted.length === 0) {
    return NextResponse.json({ message: 'Sale not found' }, { status: 404 });
  }

  if (before.lines.length > 0) {
    // Only the stock history. The amounts are already right, so the sale stays
    // deleted when this fails.
    const { error: historyError } = await sbAdmin
      .from('product_stock_changes')
      .insert(
        before.lines.map((line) => ({
          product_id: line.product_id,
          unit_id: line.unit_id,
          warehouse_id: line.warehouse_id,
          amount: line.quantity,
          creator_id: actorWorkspaceUserId,
          beneficiary_id: null,
        }))
      );

    if (historyError) {
      console.error(
        'Error recording the stock of a deleted inventory sale',
        historyError
      );
    }
  }

  await createInventoryAuditLog(sbAdmin, {
    wsId,
    eventKind: 'deleted',
    entityKind: 'sale',
    entityId: saleId,
    entityLabel:
      (before.notice?.trim().length ?? 0) > 0 ? before.notice : saleId,
    summary:
      (before.notice?.trim().length ?? 0) > 0
        ? `Deleted sale ${before.notice!.trim()}`
        : `Deleted sale ${saleId}`,
    changedFields: ['products', 'wallet_id', 'category_id', 'paid_amount'],
    before,
    after: null,
    actor,
  });

  await safelyRevalidateWorkspaceStorefronts(wsId);

  return NextResponse.json({ message: 'Sale deleted' });
}
