import { describe, expect, it } from 'vitest';
import { diffLegalDocuments } from './diff';
import { getLegalDocument, LEGAL_DOCUMENTS } from './documents';
import { getProposedLegalDocument } from './proposed';

const replacedByProposal = ['purchase-terms', 'incident-assistance'];

describe('comparison of the proposal with the in-force documents', () => {
  for (const locale of ['en', 'vi'] as const)
    for (const kind of [
      'terms',
      'privacy',
      'dpa',
      'sla',
      'subprocessors',
    ] as const)
      it(`${locale}/${kind} never reverts text published after the draft`, () => {
        const current = getLegalDocument(kind, locale).sections;
        const baseline = LEGAL_DOCUMENTS[locale][kind].sections;
        const changes = diffLegalDocuments(
          current,
          getProposedLegalDocument(kind, locale).sections
        ).filter((change) => change.kind !== 'unchanged');
        expect(changes.some((change) => change.kind === 'added')).toBe(true);
        expect(
          changes
            .filter((change) => change.kind !== 'added')
            .map((change) => change.id)
        ).toEqual(
          {
            terms: ['purchase-terms'],
            privacy: [],
            dpa: ['incident-assistance'],
            sla: ['sla-exclusions', 'sla-claims'],
            subprocessors: [],
          }[kind]
        );
        for (const change of changes) {
          if (change.kind === 'removed')
            expect(replacedByProposal).toContain(change.id);
          if (change.kind === 'revised')
            expect(
              current.find((section) => section.id === change.id)?.content
            ).toBe(
              baseline.find((section) => section.id === change.id)?.content
            );
        }
      });
});
