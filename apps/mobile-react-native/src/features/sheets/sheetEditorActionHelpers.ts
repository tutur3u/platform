import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  SHEET_LIMITS,
  type SheetSavePayload,
  type SheetSaveResult,
  type SheetWorkbookModel,
} from './editTypes';
import { buildSheetSavePayload } from './sheetWorkbookModel';

export function isConflictError(error: unknown): boolean {
  if (error === null || typeof error !== 'object') return false;
  const candidate = error as {
    statusCode?: unknown;
    status?: unknown;
    code?: unknown;
  };
  return (
    candidate.statusCode === 409 ||
    candidate.status === 409 ||
    candidate.code === 'conflict'
  );
}

export function extractErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return fallback;
}

export type SheetSaveOutcome =
  | { readonly kind: 'saved'; readonly revision: number }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'error'; readonly message: string };

export function interpretSheetSaveOutcome(
  result: SheetSaveResult,
  baseRevision: number,
  fallbackError: string
): SheetSaveOutcome {
  if (result.status === 'saved') {
    if (!Number.isInteger(result.revision) || result.revision <= baseRevision) {
      return { kind: 'error', message: fallbackError };
    }
    return { kind: 'saved', revision: result.revision };
  }
  if (result.status === 'conflict') {
    return { kind: 'conflict' };
  }
  return {
    kind: 'error',
    message: result.message?.trim() || fallbackError,
  };
}

export function interpretSheetSaveError(
  error: unknown,
  fallbackError: string
):
  | { readonly kind: 'conflict' }
  | { readonly kind: 'error'; readonly message: string } {
  if (isConflictError(error)) {
    return { kind: 'conflict' };
  }
  return {
    kind: 'error',
    message: extractErrorMessage(error, fallbackError),
  };
}

export async function executeSheetSaveAttempt(
  onSave: (
    payload: SheetSavePayload
  ) => SheetSaveResult | Promise<SheetSaveResult>,
  snapshot: SheetWorkbookModel,
  baseRevision: number,
  fallbackError: string
): Promise<SheetSaveOutcome> {
  const payload = buildSheetSavePayload(snapshot, baseRevision);
  try {
    const result = await onSave(payload);
    return interpretSheetSaveOutcome(result, baseRevision, fallbackError);
  } catch (error: unknown) {
    return interpretSheetSaveError(error, fallbackError);
  }
}

export async function executeSheetReloadAttempt(
  onReload: () => void | Promise<void>,
  fallbackError: string
): Promise<
  { readonly ok: true } | { readonly ok: false; readonly message: string }
> {
  try {
    await onReload();
    return { ok: true };
  } catch (error: unknown) {
    return { ok: false, message: extractErrorMessage(error, fallbackError) };
  }
}

export type SheetRenameValidation =
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'valid'; readonly trimmed: string };

export function validateSheetRenameDraft(
  renameDraft: string,
  displayTitle: string,
  locale: Locale
): SheetRenameValidation {
  const m = getMessages(locale);
  const trimmed = renameDraft.trim();
  if (trimmed.length === 0) {
    return { kind: 'error', message: m.commonRequired };
  }
  if (trimmed.length > SHEET_LIMITS.maxText) {
    return {
      kind: 'error',
      message: formatMessage(
        m.sheetsTitleLimitLength,
        { max: SHEET_LIMITS.maxText },
        locale
      ),
    };
  }
  if (trimmed === displayTitle) {
    return { kind: 'unchanged' };
  }
  return { kind: 'valid', trimmed };
}

export async function executeSheetRenameAttempt(
  onRename: (title: string) => string | void | Promise<string | void>,
  trimmed: string,
  fallbackError: string
): Promise<
  | { readonly ok: true; readonly title: string }
  | { readonly ok: false; readonly message: string }
> {
  try {
    const returned = await onRename(trimmed);
    const title =
      typeof returned === 'string' && returned.trim().length > 0
        ? returned.trim()
        : trimmed;
    return { ok: true, title };
  } catch (error: unknown) {
    return { ok: false, message: extractErrorMessage(error, fallbackError) };
  }
}
