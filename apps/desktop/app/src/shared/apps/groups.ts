import {
  type AppId,
  isAnotherHere,
  needsOwnPage,
  isOnlyHere,
  isPartId,
  type Needs,
  needsOf,
  onlyLeadsOnline,
  type OpenId,
} from './list.ts';

/**
 * Where an app stands on the Apps page: once, where the bar would open it. That
 * is the account for somebody who has chosen it, and this Mac for everyone
 * else. What is still on this Mac then has a button on the tile, see `kept`.
 * Lumen has its own local tile. Chat always belongs to the team.
 */
export function groupsOf(
  app: OpenId,
  {
    signedIn,
    here = false,
    own,
    offline = false,
  }: {
    signedIn: boolean;
    here?: boolean;
    own: readonly AppId[];
    offline?: boolean;
  }
): readonly Needs[] {
  if (isPartId(app)) return ['account'];
  if (app === 'lumen' || needsOwnPage(app))
    return own.includes(app) ? ['mac'] : [];
  if (here && (needsOf(app) === 'mac' || own.includes(app))) return ['mac'];
  const needs = signedIn ? 'account' : needsOf(app);
  if (needs === 'mac') return ['mac'];
  if (!own.includes(app)) return [needs];
  if (isAnotherHere(app)) return ['mac', needs];
  // These pages do all that the website's do, or lead there.
  if (isOnlyHere(app) || onlyLeadsOnline(app)) return ['mac'];
  return signedIn && !offline ? [needs] : ['mac'];
}
