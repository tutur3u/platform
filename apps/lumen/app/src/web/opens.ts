import type { WebPage } from './types';

/**
 * Whether a person can press this address in an answer that a page of the web could have led. Only the whole address of a page
 * that was really found counts. What the answer says is no proof, however well it was cleaned.
 */
export const opens = (href: string, pages: readonly WebPage[]) => pages.some(({ address }) => address === href);
