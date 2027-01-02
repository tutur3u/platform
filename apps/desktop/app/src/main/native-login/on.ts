import { CHANNEL } from '../../shared/news/entries.ts';

/** Only in Dev for now. Every other version signs in on our website. */
export const HAS_OWN_LOGIN = CHANNEL === 'dev';
