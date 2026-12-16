import type { ConsentNoticeKind, LegalLocale } from '../types';

/** Documents published for the account consent gate, beside Terms and Privacy. */
export type ConsentDocumentKind = ConsentNoticeKind;

/**
 * Stable purpose identifiers. They are stored in consent records, so an id is
 * never renamed or reused for a different purpose.
 */
export type ConsentPurposeId =
  | 'terms_and_legal_obligations'
  | 'core_service'
  | 'ai_processing'
  | 'product_email'
  | 'product_analytics'
  | 'ai_improvement';

/**
 * Age band derived from the date of birth entered at the gate. The date of
 * birth itself is never stored; only the band and the time of the check.
 */
export type ConsentAgeBand =
  | 'adult'
  | 'minor_16_17'
  | 'guardian_required'
  | 'under_13';

export type ConsentDocumentRef =
  | ConsentDocumentKind
  | 'terms'
  | 'privacy'
  | 'subprocessors';

export interface ConsentPurpose {
  /** Document the checkbox links to; its version is part of the bundle. */
  documentKind: ConsentDocumentRef;
  description: Record<LegalLocale, string>;
  id: ConsentPurposeId;
  label: Record<LegalLocale, string>;
  /** Purpose hidden and refused below this age. */
  minimumAge?: number;
  required: boolean;
}

export interface ConsentDocumentLink {
  kind: ConsentDocumentRef;
  path: string;
  version: string;
}
