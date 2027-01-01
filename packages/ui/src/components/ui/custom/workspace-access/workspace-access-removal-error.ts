/**
 * Removal refusals that carry a stable response `code`, mapped to the
 * sentence the people screen shows for them.
 */
const REMOVAL_REFUSAL_TEXT = {
  WORKSPACE_CREATOR_PROTECTED: 'creator',
  WORKSPACE_LAST_MANAGER: 'lastManager',
  WORKSPACE_PLAN_ACTIVE: 'planActive',
  WORKSPACE_BILLING_OPEN: 'billingOpen',
} as const;

/**
 * Translated sentences for a failed removal. The screen that owns the
 * translator resolves them, so every key stays a literal next to its
 * `useTranslations` binding.
 */
export interface WorkspaceAccessRemovalErrorText {
  creator: string;
  fallback: string;
  lastManager: string;
  /** Only where a member can be removed; access levels never refuse with these. */
  billingOpen?: string;
  planActive?: string;
  /** For a removal whose outcome the server didn't confirm. */
  unconfirmed?: string;
}

/**
 * A button to Billing for a refusal the reader can settle there. The server
 * sends the address only to people who may open it.
 */
export function getWorkspaceAccessRemovalToastOptions(
  error: unknown,
  label: string
) {
  const url =
    typeof error === 'object' && error !== null && 'billingUrl' in error
      ? error.billingUrl
      : undefined;
  return typeof url === 'string'
    ? { action: { label, onClick: () => window.location.assign(url) } }
    : undefined;
}

/**
 * Whether the request failed without an answer about the removal: the network
 * broke, or a server between the page and the route answered with 5xx.
 */
function isUnconfirmed(error: unknown) {
  if (typeof error !== 'object' || error === null) return false;
  if ('status' in error && typeof error.status === 'number') {
    return error.status >= 500 && errorCode(error) === null;
  }
  return error instanceof TypeError;
}

function errorCode(error: unknown) {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return null;
  }

  const { code } = error as { code?: unknown };
  return typeof code === 'string' ? code : null;
}

/**
 * The translated refusal for a known member or access-level removal code.
 */
export function getWorkspaceAccessRemovalRefusalMessage(
  error: unknown,
  text: Omit<WorkspaceAccessRemovalErrorText, 'fallback'>
) {
  const code = errorCode(error);
  if (code && Object.hasOwn(REMOVAL_REFUSAL_TEXT, code)) {
    return (
      text[REMOVAL_REFUSAL_TEXT[code as keyof typeof REMOVAL_REFUSAL_TEXT]] ??
      null
    );
  }

  return null;
}

export function describeWorkspaceAccessRemovalError(
  error: unknown,
  text: WorkspaceAccessRemovalErrorText
) {
  return (
    getWorkspaceAccessRemovalRefusalMessage(error, text) ??
    (text.unconfirmed && isUnconfirmed(error) ? text.unconfirmed : null) ??
    (error instanceof Error ? error.message : text.fallback)
  );
}

/**
 * The translated sentence for a failed access-level or default-access save.
 * A save that would leave full members without a member manager answers
 * `WORKSPACE_LAST_MANAGER`, the same refusal a removal gives.
 */
export function describeWorkspaceAccessRoleSaveError(
  error: unknown,
  text: Pick<WorkspaceAccessRemovalErrorText, 'fallback' | 'lastManager'>
) {
  if (errorCode(error) === 'WORKSPACE_LAST_MANAGER') return text.lastManager;
  return error instanceof Error ? error.message : text.fallback;
}
