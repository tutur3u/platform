import { CHANNEL, type Channel } from '../news/entries.ts';
import { isNotOnline, type OpenId } from './list.ts';
import { isInBuild } from './only-in-dev.ts';

// Remove an ID here to restore its tile, pins and shortcuts together.
const hidden = new Set<string>(['git']);

/** An app that the website doesn't have is nowhere without its page here. */
export const isHidden = (id: string, channel: Channel = CHANNEL) =>
  hidden.has(id) || (isNotOnline(id) && !isInBuild(id, channel));

/** Research now opens Lumen, without a second tile. */
export function isAvailable(app: OpenId): boolean {
  return app !== 'research' && !isHidden(app);
}
