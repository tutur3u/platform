export const noPriorPublicationHistory = Object.freeze({
  kind: 'no-prior-publication-history',
});

export class PublicationHistoryBudgetError extends Error {
  constructor(kind, limit, readUrl) {
    super(
      'Publication history budget exhausted. Unbounded or incomplete publication history.'
    );
    this.name = 'PublicationHistoryBudgetError';
    this.kind = kind;
    this.limit = limit;
    // The diagnostic renderer projects a known operation from this URL.
    Object.defineProperty(this, 'readUrl', { value: readUrl });
  }
}
