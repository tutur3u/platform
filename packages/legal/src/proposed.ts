import { getLegalDocument, LEGAL_DOCUMENTS } from './documents';
import {
  getLegalRevision,
  type ProposedLegalVersion,
  type RevisableLegalKind,
  upcomingLegalRevision,
} from './revisions';
import {
  isCoreLegalDocumentKind,
  type LegalDocument,
  type LegalSection,
} from './types';

/**
 * The proposal was drafted from the baseline documents. A section published or
 * edited after that keeps its in-force text, so the comparison shows only what
 * the proposal itself changes.
 */
function keepLaterPublications(document: LegalDocument): LegalSection[] {
  const { kind, locale } = document;
  if (!isCoreLegalDocumentKind(kind)) return document.sections;
  const baseline = LEGAL_DOCUMENTS[locale][kind].sections;
  const current = getLegalDocument(kind, locale).sections;
  const find = (sections: readonly LegalSection[], id: LegalSection['id']) =>
    sections.find((section) => section.id === id);
  return [
    ...current.flatMap((section) => {
      const original = find(baseline, section.id);
      if (original?.content !== section.content) return [section];
      return find(document.sections, section.id) ?? [];
    }),
    ...document.sections.filter((section) => !find(current, section.id)),
  ];
}

export function getProposedLegalDocument(
  kind: RevisableLegalKind,
  locale: string,
  version: ProposedLegalVersion = upcomingLegalRevision.version
): Omit<LegalDocument, 'effectiveDate'> {
  const document = getLegalRevision(kind, locale, version);
  const { effectiveDate: _effectiveDate, ...proposed } = document;
  return {
    ...proposed,
    sections:
      version === upcomingLegalRevision.version
        ? keepLaterPublications(document as LegalDocument)
        : proposed.sections,
    badge: locale === 'vi' ? 'Dự kiến' : 'Proposed',
  };
}
