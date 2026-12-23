import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { FlagValue } from './args';
import type { FinanceCommandInput } from './finance';
import { render } from './render';

function strFlag(flags: Record<string, FlagValue>, ...names: string[]) {
  for (const name of names) {
    const val = flags[name];
    if (typeof val === 'string' && val.trim().length > 0) return val.trim();
  }
  return undefined;
}

function boolFlag(flags: Record<string, FlagValue>, ...names: string[]) {
  for (const name of names) {
    const val = flags[name];
    if (val === true || val === 'true') return true;
  }
  return false;
}

function numFlag(flags: Record<string, FlagValue>, ...names: string[]) {
  const raw = strFlag(flags, ...names);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    throw new Error(`Expected a number for --${names[0]}.`);
  }
  return n;
}

// A flag typed without a usable value is refused, not taken as left out.

/** Tiers are shown from T1, and sent from 0. */
function tierFlag(flags: Record<string, FlagValue>) {
  if (flags.tier === undefined) return undefined;
  const tier = /^t?([1-9]|10)$/iu.exec(strFlag(flags, 'tier') ?? '')?.[1];
  if (!tier) {
    throw new Error('Use --tier T1, T2 and so on, as the rate table shows it.');
  }
  return Number(tier) - 1;
}

function pricePaidFlag(flags: Record<string, FlagValue>) {
  if (flags['price-paid'] === undefined) return undefined;
  const raw = strFlag(flags, 'price-paid') ?? '';
  const total = /^\d+$/u.test(raw) ? Number(raw) : 0;
  if (!Number.isSafeInteger(total) || total < 1) {
    throw new Error(
      '--price-paid must be the total paid for the lot, as a whole number.'
    );
  }
  return total;
}

function parseNeedSpec(raw: string): { amount: number; date: string } {
  const parts = raw.split('@');
  if (parts.length !== 2) {
    throw new Error('Use --need <amount>@<YYYY-MM-DD>.');
  }
  const amount = Math.round(Number(parts[0]));
  const date = parts[1]!.trim();
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error('Cash-need amount must be a positive integer.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) {
    throw new Error('Cash-need date must be YYYY-MM-DD.');
  }
  return { amount, date };
}

/**
 * Sends a money-recording request under an id the caller can reuse. The server
 * records one id once, so a retry with the same id is safe when the reply was
 * lost. The id goes to stderr first, where it survives a killed process and
 * stays out of --json output.
 */
async function sendWithRequestId<T>(
  flags: Record<string, FlagValue>,
  send: (id: string) => Promise<T>
): Promise<T> {
  const id = strFlag(flags, 'id') ?? randomUUID();
  process.stderr.write(`Request id: ${id}\n`);
  try {
    return await send(id);
  } catch (error) {
    const status = (error as { status?: unknown } | null)?.status;
    const refused = typeof status === 'number' && status >= 400 && status < 500;
    if (!refused) {
      process.stderr.write(
        `This may already be recorded. To retry without recording it twice, run the same command with --id ${id}\n`
      );
    }
    throw error;
  }
}

/** Shows the record and stops unless the void was confirmed with --yes. */
function confirmVoid(
  flags: Record<string, FlagValue>,
  json: boolean,
  record: Record<string, unknown>
): boolean {
  const dryRun = boolFlag(flags, 'dry-run');
  if (!dryRun && boolFlag(flags, 'yes')) return true;
  render(
    { dryRun: true, requiresConfirmation: !dryRun, ...record },
    { financeResource: 'instruments-void-preview', group: 'finance', json }
  );
  if (!dryRun) throw new Error('Re-run with --yes to confirm the void.');
  return false;
}

export async function handleInstruments(
  input: FinanceCommandInput,
  section: string
) {
  if (process.env.ENABLE_FINANCE_INSTRUMENTS !== 'true') {
    throw new Error(
      'Finance instruments CLI is disabled (ENABLE_FINANCE_INSTRUMENTS is not enabled).'
    );
  }

  const { client, flags, json, positionals, workspaceId } = input;
  const sub = positionals[3] || 'list';
  const arg = positionals[4];
  const api = client.finance.instruments;

  if (section === 'products') {
    if (sub === 'list') {
      render(await api.listProducts(workspaceId), {
        financeResource: 'instruments-products',
        group: 'finance',
        json,
      });
      return;
    }
    if (sub === 'get') {
      if (!arg) throw new Error('Missing product id.');
      const res = await api.listProducts(workspaceId);
      const found = (res.products ?? []).find((p) => p.id === arg);
      if (!found) throw new Error('Resource not found');
      render(found, {
        financeResource: 'instruments-products',
        group: 'finance',
        json,
      });
      return;
    }
    if (sub === 'create') {
      const issuerName = strFlag(flags, 'issuer', 'issuer-name');
      const productName = strFlag(flags, 'name', 'product-name');
      const holdingWalletId = strFlag(flags, 'holding-wallet', 'wallet');
      if (!issuerName || !productName || !holdingWalletId) {
        throw new Error(
          'products create requires --issuer, --name, and --holding-wallet.'
        );
      }
      render(
        await api.createProduct(workspaceId, {
          issuer_name: issuerName,
          product_name: productName,
          holding_wallet_id: holdingWalletId,
          currency: strFlag(flags, 'currency'),
          face_value: numFlag(flags, 'face-value'),
        }),
        { financeResource: 'instruments-products', group: 'finance', json }
      );
      return;
    }
    throw new Error(`Unknown instruments products action: ${sub}`);
  }

  if (section === 'series') {
    if (sub === 'list') {
      render(await api.listSeries(workspaceId), {
        financeResource: 'instruments-series',
        group: 'finance',
        json,
      });
      return;
    }
    if (sub === 'upsert') {
      const productId = strFlag(flags, 'product');
      const code = strFlag(flags, 'code', 'series');
      if (!productId || !code) {
        throw new Error('series upsert requires --product and --code.');
      }
      const rawDates = strFlag(flags, 'dates');
      const couponDates = rawDates
        ? rawDates.split(',').map((d) => ({
            pay_date: d.trim(),
            amount_per_certificate: null,
            source: 'manual',
          }))
        : undefined;
      render(
        await api.upsertSeries(workspaceId, {
          product_id: productId,
          series_code: code,
          coupon_rate: numFlag(flags, 'coupon-rate'),
          coupon_dates: couponDates,
        }),
        { financeResource: 'instruments-series', group: 'finance', json }
      );
      return;
    }
    throw new Error(`Unknown instruments series action: ${sub}`);
  }

  if (section === 'rates') {
    if (sub === 'list') {
      render(await api.listRateTables(workspaceId, strFlag(flags, 'product')), {
        financeResource: 'instruments-rates',
        group: 'finance',
        json,
      });
      return;
    }
    if (sub === 'get') {
      if (!arg) throw new Error('Missing rate table id.');
      const res = await api.listRateTables(workspaceId);
      const found = (res.rate_tables ?? []).find((t) => t.id === arg);
      if (!found) throw new Error('Resource not found');
      render(found, {
        financeResource: 'instruments-rates',
        group: 'finance',
        json,
      });
      return;
    }
    if (sub === 'create') {
      const productId = strFlag(flags, 'product');
      const effectiveFrom = strFlag(flags, 'effective', 'effective-from');
      const filePath = strFlag(flags, 'file');
      if (!productId || !effectiveFrom || !filePath) {
        throw new Error(
          'rates create requires --product, --effective YYYY-MM-DD, and --file <path.json>.'
        );
      }
      const raw = JSON.parse(readFileSync(filePath, 'utf8')) as Record<
        string,
        unknown
      >;
      render(
        await api.createRateTable(workspaceId, {
          product_id: productId,
          effective_from: effectiveFrom,
          effective_to: strFlag(flags, 'effective-to') ?? null,
          status: boolFlag(flags, 'active') ? 'active' : 'draft',
          source: 'cli',
          note: strFlag(flags, 'note') ?? null,
          bands: raw.bands,
          tiers: raw.tiers,
          cells: raw.cells,
        }),
        { financeResource: 'instruments-rates', group: 'finance', json }
      );
      return;
    }
    throw new Error(`Unknown instruments rates action: ${sub}`);
  }

  if (section === 'lots') {
    if (sub === 'list') {
      render(await api.listLots(workspaceId, strFlag(flags, 'status')), {
        financeResource: 'instruments-lots',
        group: 'finance',
        json,
      });
      return;
    }
    if (sub === 'get') {
      if (!arg) throw new Error('Missing lot id.');
      render(await api.getLot(workspaceId, arg), {
        financeResource: 'instruments-lots',
        group: 'finance',
        json,
      });
      return;
    }
    if (sub === 'add') {
      const productId = strFlag(flags, 'product');
      const qty = numFlag(flags, 'qty', 'quantity');
      const date = strFlag(flags, 'date', 'purchase-date');
      if (!productId || !qty || !date) {
        throw new Error('lots add requires --product, --qty, and --date.');
      }
      const pricePaid = pricePaidFlag(flags);
      const tierIndex = tierFlag(flags);
      render(
        await sendWithRequestId(flags, (id) =>
          api.createLot(workspaceId, {
            id,
            product_id: productId,
            quantity: qty,
            purchase_date: date,
            ...(pricePaid === undefined ? {} : { price_paid: pricePaid }),
            ...(tierIndex === undefined ? {} : { tier_index: tierIndex }),
            rate_table_id: strFlag(flags, 'rate-table') ?? null,
            series_id: strFlag(flags, 'series-id') ?? null,
            underlying_series: strFlag(flags, 'series') ?? null,
            coupon_anchor_date: strFlag(flags, 'coupon-anchor') ?? null,
            seller_name: strFlag(flags, 'seller') ?? null,
            bank_reference: strFlag(flags, 'ref') ?? null,
            is_confidential: boolFlag(flags, 'confidential'),
            funding_wallet_id: strFlag(flags, 'from-wallet') ?? null,
            link_to_transaction_id: strFlag(flags, 'link-transaction') ?? null,
          })
        ),
        { financeResource: 'instruments-lots', group: 'finance', json }
      );
      return;
    }
    if (sub === 'sell') {
      if (!arg) throw new Error('Missing lot id for lots sell.');
      const sellOne = boolFlag(flags, 'one');
      const sellAll = boolFlag(flags, 'all');
      if (sellOne === sellAll) {
        throw new Error('Specify exactly one of --one or --all.');
      }
      const date = strFlag(flags, 'date');
      const counterparty = strFlag(flags, 'counterparty');
      const toWallet = strFlag(flags, 'to-wallet');
      if (!date) throw new Error('lots sell requires --date YYYY-MM-DD.');

      const lotDetail = await api.getLot(workspaceId, arg);
      const lotObj = (lotDetail.lot ?? lotDetail) as {
        quantity?: number | null;
        is_redacted?: boolean;
        disposals?: Array<{ id?: string }> | null;
      };
      // Only held lots can be priced. A sale already recorded under this id is
      // a retry, and the server answers it with what was recorded.
      const retryId = strFlag(flags, 'id');
      const alreadyRecorded =
        retryId !== undefined &&
        (lotObj.disposals ?? []).some((sale) => sale.id === retryId);
      let quantity: number;
      if (sellOne) {
        quantity = 1;
      } else {
        if (
          lotObj.is_redacted ||
          typeof lotObj.quantity !== 'number' ||
          !Number.isInteger(lotObj.quantity) ||
          lotObj.quantity < 1
        ) {
          throw new Error(
            'Cannot sell --all: lot quantity is redacted or unavailable; refusing to guess.'
          );
        }
        quantity = lotObj.quantity;
      }

      const dryRun = boolFlag(flags, 'dry-run');
      const confirmed = boolFlag(flags, 'yes');
      const skipPreview = alreadyRecorded && confirmed && !dryRun;
      const preview = skipPreview
        ? {}
        : await api.getValue(workspaceId, {
            lotId: arg,
            on: date,
            quantity: String(quantity),
            changes: '0',
          });
      const previewLots = Array.isArray(preview.lots)
        ? (preview.lots as Array<{
            lotId?: string;
            isRedacted?: boolean;
            quantity?: number | null;
            breakdown?: Record<string, unknown> | null;
            error?: string | null;
          }>)
        : [];
      const previewLot = previewLots.find((l) => l.lotId === arg);
      if (
        !skipPreview &&
        (!previewLot ||
          previewLot.isRedacted ||
          !previewLot.breakdown ||
          previewLot.quantity !== quantity)
      ) {
        throw new Error(
          previewLot?.error ??
            'Cannot preview exact sale proceeds for this lot (redacted or unpriceable); refusing to proceed.'
        );
      }

      const received = numFlag(flags, 'received');

      if (dryRun || !confirmed) {
        render(
          {
            dryRun: true,
            requiresConfirmation: !dryRun,
            lotId: arg,
            mode: sellOne ? 'one' : 'all',
            quantity,
            date,
            receivedAmount: received ?? null,
            preview,
          },
          {
            financeResource: 'instruments-sell-preview',
            group: 'finance',
            json,
          }
        );
        if (!dryRun) {
          throw new Error(
            'Preview shown above. Re-run with --yes to confirm the sale.'
          );
        }
        return;
      }

      if (!counterparty || !toWallet) {
        throw new Error(
          'lots sell requires --counterparty and --to-wallet when confirming.'
        );
      }

      render(
        await sendWithRequestId(flags, (id) =>
          api.disposeLot(workspaceId, arg, {
            id,
            disposal_date: date,
            quantity,
            counterparty_name: counterparty,
            receiving_wallet_id: toWallet,
            received_amount: received ?? null,
            accept_bank_figure: boolFlag(flags, 'accept-bank-figure'),
            source: 'cli',
          })
        ),
        { financeResource: 'instruments-disposal', group: 'finance', json }
      );
      return;
    }
    if (sub === 'void') {
      if (!arg) throw new Error('Missing lot id.');
      if (!confirmVoid(flags, json, { void: 'lot', lotId: arg })) return;
      render(await api.voidLot(workspaceId, arg), {
        financeResource: 'instruments-lots',
        group: 'finance',
        json,
      });
      return;
    }
    if (sub === 'void-sale') {
      const saleId = strFlag(flags, 'sale');
      if (!arg || !saleId) {
        throw new Error('lots void-sale requires <lot-id> and --sale <id>.');
      }
      if (!confirmVoid(flags, json, { void: 'sale', lotId: arg, saleId })) {
        return;
      }
      render(await api.voidDisposal(workspaceId, arg, saleId), {
        financeResource: 'instruments-disposal',
        group: 'finance',
        json,
      });
      return;
    }
    throw new Error(`Unknown instruments lots action: ${sub}`);
  }

  if (section === 'coupons') {
    if (sub === 'list') {
      if (!arg) throw new Error('Missing lot id.');
      render(await api.listCoupons(workspaceId, arg), {
        financeResource: 'instruments-coupons',
        group: 'finance',
        json,
      });
      return;
    }
    if (sub === 'add') {
      if (!arg) throw new Error('Missing lot id.');
      const date = strFlag(flags, 'date');
      const amount = numFlag(flags, 'amount');
      if (!date || amount === undefined) {
        throw new Error('coupons add requires --date and --amount.');
      }
      render(
        await sendWithRequestId(flags, (id) =>
          api.recordCoupon(workspaceId, arg, {
            id,
            pay_date: date,
            amount_per_certificate: amount,
            receiving_wallet_id: strFlag(flags, 'to-wallet') ?? null,
            source: strFlag(flags, 'description') ? 'receipt' : 'manual',
            receipt_description: strFlag(flags, 'description') ?? null,
          })
        ),
        { financeResource: 'instruments-coupons', group: 'finance', json }
      );
      return;
    }
    if (sub === 'void') {
      const couponId = strFlag(flags, 'coupon');
      if (!arg || !couponId) {
        throw new Error('coupons void requires <lot-id> and --coupon <id>.');
      }
      if (!confirmVoid(flags, json, { void: 'coupon', lotId: arg, couponId })) {
        return;
      }
      render(await api.voidCoupon(workspaceId, arg, couponId), {
        financeResource: 'instruments-coupons',
        group: 'finance',
        json,
      });
      return;
    }
    if (sub === 'review') {
      if (!arg) throw new Error('Missing lot id.');
      const couponId = strFlag(flags, 'coupon');
      const confirm = boolFlag(flags, 'confirm');
      const dismiss = boolFlag(flags, 'dismiss');
      if (!couponId || confirm === dismiss) {
        throw new Error(
          'coupons review requires --coupon <id> and either --confirm or --dismiss.'
        );
      }
      render(
        await api.resolveCouponReview(workspaceId, arg, {
          coupon_id: couponId,
          decision: confirm ? 'confirm_received' : 'dismiss',
          receiving_wallet_id: strFlag(flags, 'to-wallet') ?? null,
        }),
        { financeResource: 'instruments-coupons', group: 'finance', json }
      );
      return;
    }
    throw new Error(`Unknown instruments coupons action: ${sub}`);
  }

  if (section === 'value') {
    const lotId = positionals[3];
    render(
      await api.getValue(workspaceId, {
        lotId,
        on: strFlag(flags, 'on'),
        changes: boolFlag(flags, 'changes') ? '1' : '0',
      }),
      { financeResource: 'instruments-value', group: 'finance', json }
    );
    return;
  }

  if (section === 'optimise') {
    const horizon = strFlag(flags, 'horizon');
    if (!horizon) throw new Error('optimise requires --horizon YYYY-MM-DD.');
    const needRaw = strFlag(flags, 'need');
    render(
      await api.optimise(workspaceId, {
        from: strFlag(flags, 'from'),
        horizon,
        alternative_rate: numFlag(flags, 'alt-rate') ?? 5.0,
        cash_need: needRaw ? parseNeedSpec(needRaw) : undefined,
        rollover_lot_id: strFlag(flags, 'rollover'),
      }),
      { financeResource: 'instruments-optimise', group: 'finance', json }
    );
    return;
  }

  throw new Error(
    `Unknown instruments subcommand: ${section}. Use products, series, rates, lots, coupons, value, or optimise.`
  );
}
