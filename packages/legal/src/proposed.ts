import {
  getLegalRevision,
  type ProposedLegalVersion,
  type RevisableLegalKind,
} from './revisions';
import type { LegalDocument } from './types';

export function getProposedLegalDocument(
  kind: RevisableLegalKind,
  locale: string,
  version?: ProposedLegalVersion
): Omit<LegalDocument, 'effectiveDate'> {
  const document = getLegalRevision(kind, locale, version);
  const { effectiveDate: _effectiveDate, ...proposed } = document;
  return {
    ...proposed,
    badge: locale === 'vi' ? 'Dự kiến' : 'Proposed',
  };
}
