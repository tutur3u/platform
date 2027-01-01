import { appPath, appRelativePathname } from '@tuturuuu/start-bridge/app-url';
import { toast } from '@tuturuuu/ui/sonner';

type Translate = (
  key:
    | 'toast.second_step_required'
    | 'toast.second_step_description'
    | 'toast.enter_code'
) => string;

type Refusal = { code?: unknown; message?: string } | null | undefined;

const SECOND_STEP_TOAST_ID = 'forms-second-step';

/**
 * Where the current page's visitor enters the code of their second sign-in
 * step. Sign-in returns to the same page. `refresh` keeps the sign-in page from
 * sending a visitor whose session only lacks that step straight back, and
 * `mfa` makes sign-in ask for the code: an approval given on another device
 * does not reach Forms on its own address.
 */
function secondStepPath() {
  const page =
    appRelativePathname(window.location.pathname, undefined) +
    window.location.search;
  return appPath(`/login?refresh=1&mfa=totp&next=${encodeURIComponent(page)}`);
}

export function isSecondStepDue(refusal: Refusal) {
  return refusal?.code === 'MFA_REQUIRED';
}

/**
 * Shows why a request was refused. When the account's second sign-in step is
 * due, the message leads to the code in a new tab, so typed answers and unsaved
 * edits stay on this page and the person can try again here. It stays open
 * until it is used or closed.
 */
export function showRequestError(
  t: Translate,
  refusal: Refusal,
  fallback: string
) {
  if (!isSecondStepDue(refusal)) {
    toast.error(refusal?.message || fallback);
    return;
  }

  toast.error(t('toast.second_step_required'), {
    id: SECOND_STEP_TOAST_ID,
    description: t('toast.second_step_description'),
    duration: Number.POSITIVE_INFINITY,
    action: {
      label: t('toast.enter_code'),
      onClick: () => {
        window.open(secondStepPath(), '_blank', 'noopener');
      },
    },
  });
}
