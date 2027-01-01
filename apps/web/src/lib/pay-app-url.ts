import { getPayBillingUrl } from '@tuturuuu/utils/pay-app-url';

export { getPayAppOrigin, getPayBillingUrl } from '@tuturuuu/utils/pay-app-url';

export function buildPayBillingSuccessUrl(
  wsId: string,
  searchParams: Record<string, string | string[] | undefined>
) {
  const target = new URL(`${getPayBillingUrl(wsId)}/success`);

  for (const [key, value] of Object.entries(searchParams)) {
    for (const entry of Array.isArray(value) ? value : [value]) {
      if (entry !== undefined) target.searchParams.append(key, entry);
    }
  }

  return target.toString();
}
