import { instrumentArgumentFlags } from './finance-instruments-flags';
import { normalizeFinanceResource } from './finance-resources';
import { resolveLinkArgumentFlags } from './links';

/** The options a command accepts, by its first two words. */
export function resolveArgumentFlags(group?: string, resource?: string) {
  return group === 'finance' &&
    normalizeFinanceResource(resource) === 'instruments'
    ? instrumentArgumentFlags
    : resolveLinkArgumentFlags(group);
}
