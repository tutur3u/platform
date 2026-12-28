import type { OpenId } from './list.ts';

// Remove an ID here to restore its tile, pins and shortcuts together.
const hidden = new Set<string>(['git']);
export const isHidden = (id: string) => hidden.has(id);

/** Research now opens Lumen, without a second tile. */
export function isAvailable(app: OpenId): boolean {
  return app !== 'research' && !isHidden(app);
}
