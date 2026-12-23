import {
  isSupportedCurrency,
  isWholeUnitCurrency,
  resolveSupportedCurrency,
} from '@tuturuuu/utils/currencies';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  type FinanceRouteAuthContext,
  getFinanceRouteContext,
  hasAnyFinancePermission,
  missingFinancePermissionResponse,
} from '../../request-access';
import {
  BoundedTextSchema,
  callPrivateInstrumentRpc,
  centsCurrencyResponse,
  instrumentsDisabledResponse,
  isFinanceInstrumentsEnabled,
  mapInstrumentRpcError,
  PositiveMoneySchema,
  type RpcErrorLike,
} from '../shared';

interface Params {
  params: Promise<{ wsId: string }>;
}

const VND_FACE_VALUE = 100_000_000;
const CURRENCY_SETTING = 'Settings > Finance > Default Currency';

const CreateProductSchema = z.object({
  issuer_name: BoundedTextSchema,
  product_name: BoundedTextSchema,
  holding_wallet_id: z.guid(),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Z]{3}$/u)
    .optional(),
  face_value: PositiveMoneySchema.max(100_000_000_000_000).optional(),
  underlying_term_months: z.number().int().min(1).max(600).default(36),
  coupon_interval_months: z.number().int().min(1).max(120).nullish(),
  coupon_record_rule: z
    .literal('strictly_after_purchase')
    .default('strictly_after_purchase'),
  rounding_mode: z.literal('half_up').default('half_up'),
});

/** Lots are priced with the other fields, so only the names can change. */
const RenameProductSchema = z.strictObject({
  id: z.guid(),
  issuer_name: BoundedTextSchema,
  product_name: BoundedTextSchema,
});

type ProductNames = Pick<
  z.infer<typeof RenameProductSchema>,
  'issuer_name' | 'product_name'
>;

interface ProductNamesQuery {
  eq: (column: 'id' | 'ws_id', value: string) => ProductNamesQuery;
  select: (columns: string) => {
    maybeSingle: () => PromiseLike<{
      data: (ProductNames & { id: string }) | null;
      error: RpcErrorLike | null;
    }>;
  };
}

/** The generated types do not know the instrument tables yet. */
interface ProductNamesClient {
  from: (table: 'finance_instrument_products') => {
    update: (names: ProductNames) => ProductNamesQuery;
  };
}

export async function GET(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  if (!isFinanceInstrumentsEnabled()) return instrumentsDisabledResponse();

  const { wsId } = await params;
  const access = await getFinanceRouteContext(req, wsId, authContext);
  if (access.response) return access.response;

  const { normalizedWsId, permissions, sbAdmin, user } = access.context;
  if (
    !hasAnyFinancePermission(permissions, [
      'manage_finance',
      'view_transactions',
    ])
  ) {
    return missingFinancePermissionResponse();
  }

  const { data, error } = await callPrivateInstrumentRpc<{
    products?: unknown[];
  }>(sbAdmin, 'read_finance_instruments_portfolio', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_status: null,
  });

  if (error) return mapInstrumentRpcError(error);
  return NextResponse.json({ products: data?.products ?? [] });
}

export async function POST(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  if (!isFinanceInstrumentsEnabled()) return instrumentsDisabledResponse();

  const { wsId } = await params;
  const access = await getFinanceRouteContext(req, wsId, authContext);
  if (access.response) return access.response;

  const { normalizedWsId, permissions, sbAdmin, user } = access.context;
  if (permissions.withoutPermission('manage_finance')) {
    return missingFinancePermissionResponse();
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = CreateProductSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid product payload', errors: parsed.error.issues },
      { status: 400 }
    );
  }

  const d = parsed.data;
  // Totals add every lot together, so each product uses the one currency the
  // workspace is kept in.
  const { data: config, error: configError } = await sbAdmin
    .from('workspace_configs')
    .select('value')
    .eq('ws_id', normalizedWsId)
    .eq('id', 'DEFAULT_CURRENCY')
    .maybeSingle();
  if (configError) {
    console.error('Error reading the workspace currency:', configError);
    return NextResponse.json(
      {
        message:
          'The workspace currency could not be read, so no product was created. Try again.',
      },
      { status: 503 }
    );
  }
  const currency = resolveSupportedCurrency(config?.value);
  const hasDefault = isSupportedCurrency(config?.value ?? '');
  const wanted = d.currency ?? (hasDefault ? currency : undefined);
  if (wanted && !isWholeUnitCurrency(wanted)) {
    return centsCurrencyResponse(wanted);
  }
  // Without a setting the workspace counts as dollars, which nobody chose.
  if (!hasDefault) {
    return NextResponse.json(
      {
        message: `This workspace has no default currency, so no product was created. Choose one in ${CURRENCY_SETTING}, then try again.`,
      },
      { status: 400 }
    );
  }
  if (d.currency && d.currency !== currency) {
    return NextResponse.json(
      {
        message: `This workspace uses ${currency}, so no product in ${d.currency} was created. Change the currency in ${CURRENCY_SETTING}, then try again.`,
      },
      { status: 400 }
    );
  }
  const faceValue =
    d.face_value ?? (currency === 'VND' ? VND_FACE_VALUE : undefined);
  if (faceValue === undefined) {
    return NextResponse.json(
      { message: `Face value is required for a product in ${currency}` },
      { status: 400 }
    );
  }

  const { data, error } = await callPrivateInstrumentRpc<
    Record<string, unknown>
  >(sbAdmin, 'create_finance_instrument_product', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_issuer_name: d.issuer_name,
    p_product_name: d.product_name,
    p_holding_wallet_id: d.holding_wallet_id,
    p_currency: currency,
    p_face_value: faceValue,
    p_underlying_term_months: d.underlying_term_months,
    p_coupon_interval_months: d.coupon_interval_months ?? null,
    p_coupon_record_rule: d.coupon_record_rule,
    p_rounding_mode: d.rounding_mode,
  });

  if (error) return mapInstrumentRpcError(error);
  return NextResponse.json(data, { status: 201 });
}

/** Renames a product. */
export async function PATCH(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  if (!isFinanceInstrumentsEnabled()) return instrumentsDisabledResponse();

  const { wsId } = await params;
  const access = await getFinanceRouteContext(req, wsId, authContext);
  if (access.response) return access.response;

  const { normalizedWsId, permissions, sbAdmin } = access.context;
  if (permissions.withoutPermission('manage_finance')) {
    return missingFinancePermissionResponse();
  }

  const parsed = RenameProductSchema.safeParse(
    await req.json().catch(() => null)
  );
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid product payload', errors: parsed.error.issues },
      { status: 400 }
    );
  }

  const { id, issuer_name, product_name } = parsed.data;
  const { data, error } = await (
    sbAdmin.schema('private') as unknown as ProductNamesClient
  )
    .from('finance_instrument_products')
    .update({ issuer_name, product_name })
    .eq('ws_id', normalizedWsId)
    .eq('id', id)
    .select('id, issuer_name, product_name')
    .maybeSingle();

  if (error) return mapInstrumentRpcError(error);
  if (!data) {
    return NextResponse.json(
      { message: 'Resource not found' },
      { status: 404 }
    );
  }
  return NextResponse.json(data);
}
