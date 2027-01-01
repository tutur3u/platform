import type { OpenId } from './list.ts';

// Remove an ID here to restore its tile, pins and shortcuts together.
const hidden = new Set<string>(['git']);
export const isHidden = (id: string) => hidden.has(id);

/** Old names of the one chat, the app `lumen`. People see it as Mira. */
const inMira = new Set<string>(['lumen', 'research', 'mira', 'rewise']);
export const opensMira = (
  id: string
): id is 'lumen' | 'research' | 'mira' | 'rewise' => inMira.has(id);

/** Research, Mira and Rewise open that one chat, without a tile of their own. */
export function isAvailable(app: OpenId): boolean {
  return (app === 'lumen' || !opensMira(app)) && !isHidden(app);
}
