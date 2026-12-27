import type { ChatScope } from './types';

/**
 * Whether a chat that is limited to datasets also uses what their records link to in other ones, as long as nobody chose for
 * that chat. The one place that decides it: what a question sends and what the app says both come from here.
 */
export const LINKED_BY_DEFAULT = false;

/**
 * How far a question follows links from the records it may use.
 * - all: to any record. A chat about everything, or one where the person included linked records.
 * - inside: only to records of the datasets the chat is limited to. Nothing of another one is sent, not even a name.
 * - none: not at all. The person chose exactly these records.
 */
export type Reach = 'all' | 'inside' | 'none';
export const reachOf = (scope: ChatScope, linked: boolean): Reach => scope.kind === 'all' ? 'all' : scope.kind === 'records' ? 'none' : linked ? 'all' : 'inside';
