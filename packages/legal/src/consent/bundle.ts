import type { LegalDocument, LegalLocale } from '../types';
import {
  type CalendarDate,
  ageBandForAge,
  canSelfConsent,
  completedYears,
  minimumAgeForBand,
} from './age';
import { CONSENT_DOCUMENTS_VERSION } from './dates';
import { AI_NOTICE_DOCUMENTS } from './document-ai-notice';
import { CHILDREN_NOTICE_DOCUMENTS } from './document-children-notice';
import { PERSONAL_DATA_CONSENT_DOCUMENTS } from './document-personal-data-consent';
import { CONSENT_PURPOSES, isConsentPurposeId } from './purposes';
import type {
  ConsentAgeBand,
  ConsentDocumentKind,
  ConsentDocumentLink,
  ConsentPurposeId,
} from './types';

/**
 * Version of the whole consent bundle that a record captures. Any wording or
 * document change bumps it.
 */
export const LEGAL_CONSENT_BUNDLE_VERSION = CONSENT_DOCUMENTS_VERSION;

/**
 * Version class that decides re-consent. Bump it only for a material change
 * (new required purpose, new processor category, changed age rule); editorial
 * edits keep it, so existing users are not asked again.
 */
export const LEGAL_CONSENT_MATERIAL_VERSION = 1;

const CONSENT_DOCUMENTS: Record<
  ConsentDocumentKind,
  Record<LegalLocale, LegalDocument>
> = {
  'ai-notice': AI_NOTICE_DOCUMENTS,
  'children-notice': CHILDREN_NOTICE_DOCUMENTS,
  'personal-data-consent': PERSONAL_DATA_CONSENT_DOCUMENTS,
};

export const CONSENT_DOCUMENT_PATHS: Record<ConsentDocumentKind, string> = {
  'ai-notice': '/legal/ai-notice',
  'children-notice': '/legal/children',
  'personal-data-consent': '/legal/personal-data-consent',
};

export function getConsentDocument(
  kind: ConsentDocumentKind,
  locale: string
): LegalDocument {
  return CONSENT_DOCUMENTS[kind][locale === 'vi' ? 'vi' : 'en'];
}

/** Documents a consent record pins, with the version each one had. */
export const CONSENT_BUNDLE_DOCUMENTS: readonly ConsentDocumentLink[] = [
  { kind: 'terms', path: '/terms', version: CONSENT_DOCUMENTS_VERSION },
  { kind: 'privacy', path: '/privacy', version: CONSENT_DOCUMENTS_VERSION },
  {
    kind: 'personal-data-consent',
    path: CONSENT_DOCUMENT_PATHS['personal-data-consent'],
    version: CONSENT_DOCUMENTS_VERSION,
  },
  {
    kind: 'ai-notice',
    path: CONSENT_DOCUMENT_PATHS['ai-notice'],
    version: CONSENT_DOCUMENTS_VERSION,
  },
  {
    kind: 'children-notice',
    path: CONSENT_DOCUMENT_PATHS['children-notice'],
    version: CONSENT_DOCUMENTS_VERSION,
  },
];

export function consentBundleDocumentVersions(): Record<string, string> {
  return Object.fromEntries(
    CONSENT_BUNDLE_DOCUMENTS.map((document) => [
      document.kind,
      document.version,
    ])
  );
}

/** Purposes offered to an age band, in display order. */
export function consentPurposesForAgeBand(band: ConsentAgeBand) {
  const age = minimumAgeForBand(band);
  return CONSENT_PURPOSES.filter(
    (purpose) => purpose.minimumAge === undefined || age >= purpose.minimumAge
  );
}

export interface ConsentSubmissionInput {
  dateOfBirth: CalendarDate;
  grantedPurposes: readonly unknown[];
  today: CalendarDate;
}

export type ConsentSubmissionResult =
  | {
      ageBand: ConsentAgeBand;
      denied: ConsentPurposeId[];
      granted: ConsentPurposeId[];
      ok: true;
    }
  | { ageBand: ConsentAgeBand; ok: false; reason: 'age_not_eligible' }
  | { ok: false; reason: 'invalid_date_of_birth' }
  | { ok: false; reason: 'invalid_purpose' }
  | { ok: false; reason: 'required_purpose_missing' };

/**
 * Validates a gate submission. The date of birth is used only to derive the
 * age band and is not part of the result. Every offered purpose that is not
 * granted is recorded as denied, so the record shows the full choice.
 */
export function evaluateConsentSubmission(
  input: ConsentSubmissionInput
): ConsentSubmissionResult {
  const age = completedYears(input.dateOfBirth, input.today);
  if (age === null) return { ok: false, reason: 'invalid_date_of_birth' };
  const ageBand = ageBandForAge(age);
  if (!canSelfConsent(ageBand)) {
    return { ageBand, ok: false, reason: 'age_not_eligible' };
  }
  if (!input.grantedPurposes.every(isConsentPurposeId)) {
    return { ok: false, reason: 'invalid_purpose' };
  }
  const offered = consentPurposesForAgeBand(ageBand);
  const requested = new Set<ConsentPurposeId>(
    input.grantedPurposes as ConsentPurposeId[]
  );
  if (![...requested].every((id) => offered.some((p) => p.id === id))) {
    return { ok: false, reason: 'invalid_purpose' };
  }
  if (
    !offered.every((purpose) => !purpose.required || requested.has(purpose.id))
  ) {
    return { ok: false, reason: 'required_purpose_missing' };
  }
  return {
    ageBand,
    denied: offered.filter((p) => !requested.has(p.id)).map((p) => p.id),
    granted: offered.filter((p) => requested.has(p.id)).map((p) => p.id),
    ok: true,
  };
}
