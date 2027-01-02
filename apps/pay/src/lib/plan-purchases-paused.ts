/** Error code of a plan purchase or plan change refused during a pause. */
export const PLAN_PURCHASES_PAUSED_CODE = 'PLAN_PURCHASES_PAUSED';

export function isPlanPurchasesPausedError(error: unknown) {
  return (
    error instanceof Error &&
    'code' in error &&
    error.code === PLAN_PURCHASES_PAUSED_CODE
  );
}
