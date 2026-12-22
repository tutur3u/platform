'use client';

import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';

function statusOf(error: unknown) {
  if (!error || typeof error !== 'object' || !('status' in error)) return 0;
  const status = Number(error.status);
  return Number.isFinite(status) ? status : 0;
}

/**
 * A request the app proxy refused because the sign-in session ended (401).
 * Not a data failure, and the form must stay as typed.
 */
export function isSessionExpiredRequestError(error: unknown) {
  return statusOf(error) === 401;
}

/**
 * A data error that should replace the form: an ended session never does.
 * (A missing permission is decided by each form: customers and their groups
 * always block, the other lists do not.)
 */
export function liveError<E>(error: E) {
  return isSessionExpiredRequestError(error) ? null : error;
}

/** Guard refusals written by the app proxy before any route handler runs. */
const PROXY_SESSION_REFUSALS = new Set([
  'app-session-unauthenticated',
  'auth-assurance-unauthenticated',
]);

function guardReasonOf(error: unknown) {
  if (!error || typeof error !== 'object' || !('guardReason' in error))
    return undefined;
  return typeof error.guardReason === 'string' ? error.guardReason : undefined;
}

/**
 * What a failed invoice create means for the person:
 * - `session`: a 401 the app proxy wrote in front of the handler (it carries
 *   the guard's session reason), so nothing ran and nothing was saved.
 * - `rejected`: the handler refused it (4xx other than 401 and 408). A few
 *   refusals come after the insert, so the toast still says to check the
 *   invoice list first.
 * - `unknown`: any other 401 (the handler's own), no answer, a timeout or a
 *   server error. It may have been saved: never invite a plain retry.
 */
export type InvoiceCreateFailure = 'session' | 'rejected' | 'unknown';

export function classifyInvoiceCreateFailure(
  error: unknown
): InvoiceCreateFailure {
  const status = statusOf(error);
  if (status === 401)
    return PROXY_SESSION_REFUSALS.has(guardReasonOf(error) ?? '')
      ? 'session'
      : 'unknown';
  if (status >= 400 && status < 500 && status !== 408) return 'rejected';
  return 'unknown';
}

/**
 * Sign in again in a new tab, so this tab keeps everything typed in the
 * form. The new tab loads this page, which goes through sign-in.
 */
export function openSignInTab() {
  window.open(window.location.href, '_blank', 'noopener');
}

/**
 * Tells the person about a failed create whose outcome is not a plain
 * refusal. Returns false for a refusal, which the caller reports itself.
 */
export function notifyInvoiceCreateFailure(
  error: unknown,
  t: (key: string) => string
) {
  const failure = classifyInvoiceCreateFailure(error);
  if (failure === 'session')
    // Refused before saving; the form keeps everything typed.
    toast(t('ws-invoices.create_session_expired'), {
      action: { label: t('ws-invoices.sign_in_again'), onClick: openSignInTab },
    });
  // It may have been saved: never invite a plain retry.
  else if (failure === 'unknown')
    toast(t('ws-invoices.create_outcome_unknown'));
  return failure !== 'rejected';
}

/** The reason the server refused an invoice, or '' when it gave none. */
export function invoiceRefusalReason(
  error: unknown,
  t: (key: string) => string
) {
  if (!(error instanceof Error)) return '';
  if ('code' in error && error.code === 'INVOICE_TOTAL_MISMATCH')
    return t('ws-invoices.total_mismatch');
  if ('code' in error && error.code === 'INVOICE_CURRENCY_CHANGE_NOT_ALLOWED')
    return t('ws-invoices.wallet_currency_refused');
  if (error.message.toLowerCase().includes('promotion usage limit reached'))
    return t('ws-invoices.promotion_limit_reached');
  return error.message;
}

/**
 * Above the form while any of its data requests meets an ended session: the
 * form stays, with everything typed in it, and sign-in opens in a new tab.
 */
export function InvoiceSessionBanner({
  errors,
  onRetry,
}: {
  errors: unknown[];
  onRetry: () => void;
}) {
  if (!errors.some(isSessionExpiredRequestError)) return null;
  return (
    <div className="lg:col-span-2">
      <InvoiceSessionNotice onRetry={onRetry} />
    </div>
  );
}

/** Above the form while its data requests meet an ended session. */
export function InvoiceSessionNotice({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations();
  return (
    <div
      role="alert"
      className="flex flex-col gap-3 rounded-lg border border-dynamic-orange/30 bg-dynamic-orange/5 p-4 sm:flex-row sm:items-center"
    >
      <p className="flex-1 text-sm">{t('ws-invoices.session_expired')}</p>
      <div className="flex gap-2">
        <Button type="button" onClick={openSignInTab}>
          {t('ws-invoices.sign_in_again')}
        </Button>
        <Button type="button" variant="outline" onClick={onRetry}>
          {t('common.retry')}
        </Button>
      </div>
    </div>
  );
}
