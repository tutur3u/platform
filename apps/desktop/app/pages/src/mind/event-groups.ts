import { EVENTS, type EventKind } from './types';

const ME: readonly EventKind[] = ['captured', 'profile', 'source', 'removed', 'unlinked'];

/** What Activity can be narrowed to. The first two share everything between them. The others look at one side of it. */
export const EVENT_GROUPS = {
  me: ME,
  lumen: EVENTS.filter((kind) => !ME.includes(kind)),
  imports: ['source', 'removed', 'added', 'updated', 'cut', 'missing', 'skipped', 'failed'],
  links: ['linked', 'unlinked', 'suggested'],
  errors: ['error', 'failed'],
} as const satisfies Record<string, readonly EventKind[]>;
export type EventGroup = keyof typeof EVENT_GROUPS;
export const isEventGroup = (value: unknown): value is EventGroup => typeof value === 'string' && Object.hasOwn(EVENT_GROUPS, value);
/** Addresses from before the groups name one kind. */
export const groupOf = (kind: unknown) => (['errors', 'links', 'imports', 'me', 'lumen'] as const).find((group) => (EVENT_GROUPS[group] as readonly unknown[]).includes(kind));
