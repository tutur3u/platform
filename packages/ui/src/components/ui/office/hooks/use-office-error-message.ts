'use client';

import { useTranslations } from 'next-intl';
import { type OfficeApiCode, officeErrorCode } from '../lib/office-errors';

/** Translated message for a failed Office request; unknown codes stay generic. */
export function useOfficeErrorMessage() {
  const t = useTranslations('office-api');
  const messages: Record<OfficeApiCode, string> = {
    folder_not_empty: t('folder_not_empty'),
    forbidden: t('forbidden'),
    invalid_folder: t('invalid_folder'),
    invalid_kind: t('invalid_kind'),
    invalid_member: t('invalid_member'),
    invalid_request: t('invalid_request'),
    invalid_share_link: t('invalid_share_link'),
    kind_disabled: t('kind_disabled'),
    not_found: t('not_found'),
    payload_too_large: t('payload_too_large'),
    request_failed: t('request_failed'),
    unauthorized: t('unauthorized'),
  };
  return (error: unknown) => messages[officeErrorCode(error)];
}
