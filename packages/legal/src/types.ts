export type LegalLocale = 'en' | 'vi';

export type LegalDocumentKind =
  | 'privacy'
  | 'terms'
  | 'dpa'
  | 'sla'
  | 'subprocessors';

const CORE_LEGAL_DOCUMENT_KINDS: readonly string[] = [
  'privacy',
  'terms',
  'dpa',
  'sla',
  'subprocessors',
] satisfies readonly LegalDocumentKind[];

export function isCoreLegalDocumentKind(
  kind: string
): kind is LegalDocumentKind {
  return CORE_LEGAL_DOCUMENT_KINDS.includes(kind);
}

export type CommunityPolicyKind = 'acceptable-use' | 'community-guidelines';

/** Consent-gate documents; defined with the consent bundle. */
export type ConsentNoticeKind =
  | 'personal-data-consent'
  | 'ai-notice'
  | 'children-notice';

export type LegalSectionTone =
  | 'purple'
  | 'blue'
  | 'green'
  | 'orange'
  | 'cyan'
  | 'indigo'
  | 'emerald'
  | 'amber'
  | 'rose';

export interface LegalSummaryRow {
  summary: string;
  topic: string;
}

export interface LegalSection {
  id?: string;
  content: string;
  icon:
    | 'shield'
    | 'file'
    | 'users'
    | 'lock'
    | 'clock'
    | 'globe'
    | 'database'
    | 'scale'
    | 'credit-card'
    | 'code'
    | 'server'
    | 'bell';
  title: string;
  tone: LegalSectionTone;
}

export interface LegalDocument {
  badge: string;
  effectiveDate: string;
  footer: string;
  highlightedWord: string;
  kind: LegalDocumentKind | CommunityPolicyKind | ConsentNoticeKind;
  locale: LegalLocale;
  publishedDate: string;
  reviewRequired: boolean;
  sections: LegalSection[];
  summaryDescription: string;
  summaryRows: LegalSummaryRow[];
  summaryTitle: string;
  title: string;
  version: string;
}

export interface ArchivedLegalVersion {
  effectiveDate: string;
  kind: LegalDocumentKind | CommunityPolicyKind;
  locale: LegalLocale;
  version: string;
}

export interface Subprocessor {
  changedAt: string;
  dataCategories: readonly string[];
  name: string;
  privacyUrl: string;
  purpose: string;
  regions: readonly string[];
}
