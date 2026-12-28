/** The notice that somebody accepts before RMIT Val can be used. */

/**
 * A new text needs a new version here. Then everybody is asked again, and Val
 * is off until they accept.
 */
export const NOTICE_VERSION = '2026-12-27.4';

export const VAL_LINKS = {
  terms:
    'https://www.rmit.edu.au/content/dam/rmit/au/en/students/documents/services-support/study-support/val-terms-of-use.pdf',
  privacy: 'https://www.rmit.edu.au/utilities/privacy',
  use: 'https://policies.rmit.edu.au/document/view.php?id=76',
  about: 'https://www.rmit.edu.au/students/support-services/study-support/val',
} as const;

/** What Settings shows. `round` belongs to one person and one state. */
export type ValSwitch =
  | { is: 'signed-out' }
  | { is: 'unavailable' }
  | { is: 'off'; round: number; version: string }
  | { is: 'on'; round: number; hasKey: boolean };
