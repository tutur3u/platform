const RECORD_CHANGED_CODES: readonly unknown[] = ['40001', 'PT409'];

/**
 * Whether a database error code says the record changed since it was read.
 * Database functions use `PT409`; older ones still use `40001`.
 */
export function isRecordChangedCode(code: unknown) {
  return RECORD_CHANGED_CODES.includes(code);
}
