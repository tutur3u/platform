type TransferIntegrityIncident = {
  wsId: string;
  fromTransactionId: string;
  toTransactionId: string;
  linkError?: string;
  cleanupError?: string;
  // Set when migrating an existing pair (PATCH) linked it but the update of
  // its rows failed. The link is kept, so the pair stays a transfer and an
  // edit (PUT) can repair its amounts; the incident flags it for follow-up.
  updateError?: string;
};

export function notifyTransferIntegrityIncident(
  incident: TransferIntegrityIncident
) {
  console.error('[FinanceTransferIntegrityIncident]', incident);
  process.emit('finance-transfer-integrity-incident', incident);
}
