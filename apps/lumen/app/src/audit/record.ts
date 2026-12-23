import type { Logger } from '../logs/logger';
import type { AuditInput, AuditStore } from './store';

type Audit = Pick<AuditStore, 'append'>;
type Log = Pick<Logger, 'log'>;

/** Adds a line to the audit. When it cannot be written, the log says which one, and the request still reports the error. */
export const recordOrThrow = (audit: Audit, logger: Log) => (input: AuditInput) => {
  try {
    audit.append(input);
  } catch (error) {
    logger.log('error', 'app', 'audit_not_written', 'A line could not be added to the audit', { action: input.action, id: input.entity, outcome: input.outcome, error: String(error) });
    throw error;
  }
};

/** For a change that was already made: when its line cannot be written, the log says so and the work goes on. */
export const recordOrLog = (audit: Audit, logger: Log) => (input: AuditInput) => {
  try { recordOrThrow(audit, logger)(input); } catch { /* In the log. */ }
};
