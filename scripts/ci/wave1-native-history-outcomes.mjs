export const noPriorPublicationHistory = Object.freeze({
  kind: 'no-prior-publication-history',
});

export class PublicationHistoryBudgetError extends Error {
  constructor(kind, limit) {
    super(
      'Publication history budget exhausted. Unbounded or incomplete publication history.'
    );
    this.name = 'PublicationHistoryBudgetError';
    this.kind = kind;
    this.limit = limit;
  }
}
