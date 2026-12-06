export type PresortRule =
  | 'security-controls'
  | 'rls-grants'
  | 'service-role'
  | 'known-unfixed-gap';

export const PRESORT_INTERNAL_RULES: readonly (readonly [
  PresortRule,
  RegExp,
])[] = [
  [
    'security-controls',
    /\b(?:security\s+controls?|security\s+(?:database\s+)?contract|defen[cs]e\s+in\s+depth|fail[\s-]+closed|safety\s+guards?)\b/i,
  ],
  [
    'rls-grants',
    /\b(?:row[\s-]+level\s+(?:security|polic(?:y|ies))|RLS|(?:anon|authenticated)\b[^.\n]{0,60}\b(?:role|privilege|grant)s?|role\s+grants?|privileges?\s+on\s+(?:public|auth)\.)/i,
  ],
  [
    'service-role',
    /\b(?:service[\s_-]role|createAdminClient|SUPABASE_SERVICE_ROLE)\b/i,
  ],
  [
    'known-unfixed-gap',
    /\b(?:known\s+unfixed\s+gap|do\s+not\s+yet\s+atomically|still\s+require(?:s)?\s+(?:coverage|reconciliation)|remain(?:s)?\s+pending\s+for\s+investigation|left\s+for\s+a\s+separate\s+(?:batched\s+)?cleanup|pending\s+cleanup)\b/i,
  ],
];

export interface PresortResult {
  defaultDisposition: 'internal' | 'review';
  matchedRules: PresortRule[];
}

/**
 * Default pre-sort classifier for unreviewed docs pages.
 * Pages describing security controls, RLS/grants, service-role usage, or known
 * unfixed gaps default to `internal` without emitting raw source text.
 */
export function classifyPresortDefault(source: string): PresortResult {
  const matchedRules: PresortRule[] = [];
  for (const [rule, pattern] of PRESORT_INTERNAL_RULES) {
    if (pattern.test(source)) matchedRules.push(rule);
  }
  return {
    defaultDisposition: matchedRules.length > 0 ? 'internal' : 'review',
    matchedRules,
  };
}
