import { InternalApiError } from '@tuturuuu/internal-api';

/** Error codes the Office API returns, translated under `office-api`. */
const OFFICE_API_CODES = [
  'folder_not_empty',
  'forbidden',
  'invalid_folder',
  'invalid_kind',
  'invalid_member',
  'invalid_request',
  'invalid_share_link',
  'kind_disabled',
  'not_found',
  'payload_too_large',
  'request_failed',
  'unauthorized',
] as const;

export type OfficeApiCode = (typeof OFFICE_API_CODES)[number];

/** Message key for a failed Office request; unknown failures stay generic. */
export function officeErrorCode(error: unknown): OfficeApiCode {
  const code = error instanceof InternalApiError ? error.code : undefined;
  return OFFICE_API_CODES.find((known) => known === code) ?? 'request_failed';
}
