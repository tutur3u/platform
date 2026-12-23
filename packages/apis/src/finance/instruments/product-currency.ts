import type { TypedSupabaseClient } from '@tuturuuu/supabase';
import {
  isSupportedCurrency,
  isWholeUnitCurrency,
  resolveSupportedCurrency,
} from '@tuturuuu/utils/currencies';
import { NextResponse } from 'next/server';
import { centsCurrencyResponse } from './shared';

const VND_FACE_VALUE = 100_000_000;
const CURRENCY_SETTING = 'Settings > Finance > Default Currency';

/**
 * The one currency a new product can use. Totals add every lot together, so it
 * is the currency the workspace is kept in, and `asked` may only repeat it.
 */
export async function newProductCurrency(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  asked?: string
): Promise<
  | { currency: string; response?: never }
  | { currency?: never; response: NextResponse }
> {
  const refuse = (status: number, message: string) => ({
    response: NextResponse.json({ message }, { status }),
  });
  const { data: config, error } = await sbAdmin
    .from('workspace_configs')
    .select('value')
    .eq('ws_id', wsId)
    .eq('id', 'DEFAULT_CURRENCY')
    .maybeSingle();
  if (error) {
    console.error('Error reading the workspace currency:', error);
    return refuse(
      503,
      'The workspace currency could not be read, so no product was created. Try again.'
    );
  }
  const currency = resolveSupportedCurrency(config?.value);
  const hasDefault = isSupportedCurrency(config?.value ?? '');
  const wanted = asked ?? (hasDefault ? currency : undefined);
  if (wanted && !isWholeUnitCurrency(wanted)) {
    return { response: centsCurrencyResponse(wanted) };
  }
  // Without a setting the workspace counts as dollars, which nobody chose.
  if (!hasDefault) {
    return refuse(
      400,
      `This workspace has no default currency, so no product was created. Choose one in ${CURRENCY_SETTING}, then try again.`
    );
  }
  if (asked && asked !== currency) {
    return refuse(
      400,
      `This workspace uses ${currency}, so no product in ${asked} was created. Change the currency in ${CURRENCY_SETTING}, then try again.`
    );
  }
  return { currency };
}

/** What one certificate is worth when nobody says so. */
export const usualFaceValue = (currency: string) =>
  currency === 'VND' ? VND_FACE_VALUE : undefined;
