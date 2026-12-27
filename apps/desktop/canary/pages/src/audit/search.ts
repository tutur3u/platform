import { enAudit } from '../ui/i18n/en-audit';
import { enData } from '../ui/i18n/en-data';
import { enInsights } from '../ui/i18n/en-insights';
import { viAudit } from '../ui/i18n/vi-audit';
import { viData } from '../ui/i18n/vi-data';
import { viInsights } from '../ui/i18n/vi-insights';
import { AUDIT_WORDS, OUTCOME_WORDS } from '../ui/lib/audit-words';
import { matchesSearch } from '../ui/lib/settings-search';
import type { AuditInput } from './store';

/** What stands in the list for the words someone typed. */
export interface AuditMatches {
  /** Addresses whose words match when the change was made, and when it was only attempted. */
  done: string[];
  attempted: string[];
  actors: AuditInput['actor'][];
  outcomes: string[];
}

const LANGUAGES = [{ audit: enAudit, data: enData, insights: enInsights }, { audit: viAudit, data: viData, insights: viInsights }];
const ACTORS: AuditInput['actor'][] = ['user', 'model', 'import', 'system'];

/** The audit stores addresses, and the page shows words. This finds the words in either language, with or without accents. */
export function auditMatches(query: string): AuditMatches {
  const shown = (text: string) => matchesSearch(query, text);
  const addresses = (attempt: boolean) => Object.entries(AUDIT_WORDS).filter(([, key]) => LANGUAGES.some(({ audit }) =>
    shown(attempt ? audit['audit.attempt'].replace('{action}', audit[key]) : audit[key]))).map(([address]) => address);
  return {
    done: addresses(false),
    attempted: addresses(true),
    actors: ACTORS.filter((actor) => LANGUAGES.some(({ data }) => shown(data[`history.actor.${actor}`]))),
    outcomes: Object.entries(OUTCOME_WORDS).filter(([, key]) => LANGUAGES.some(({ insights }) => shown(insights[key]))).map(([outcome]) => outcome),
  };
}
