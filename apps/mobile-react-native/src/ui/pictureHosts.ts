import { createContext } from 'react';
import { parseHttpUrl } from '../logic/shared/url';

/** The hosts that `Avatar` loads pictures from. There are none by default. */
export const PictureHosts = createContext<readonly string[]>([]);

/** The address of a picture on one of the hosts, or null for any other. */
export function ownPictureUrl(
  uri: string | null | undefined,
  hosts: readonly string[]
): string | null {
  const url = parseHttpUrl(uri);
  return url?.scheme === 'https' &&
    url.port === null &&
    hosts.includes(url.host.toLowerCase())
    ? url.href
    : null;
}
