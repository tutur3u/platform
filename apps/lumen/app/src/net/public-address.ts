import { lookup } from 'node:dns/promises';
import { networkInterfaces } from 'node:os';
// As a whole: taken out one by one, its functions no longer find each other and every address looks wrong.
import * as ipaddr from 'ipaddr.js';
import { refuseOffline } from './offline';

export const ADDRESS_MOST = 2_000;
/** Names that are kept for a computer itself or a network at home or at work, whatever a server there answers. */
const INSIDE = /(?:^|\.)(?:localhost|local|localdomain|internal|intranet|lan|home|corp|private|home\.arpa|test|invalid|example|onion)$/;
/** Providers hand a home a block of this size at least, so its other devices share the start of the address. */
const HOME_BITS = 56;

/** An address of the open web: only http and https, their usual ports, no name or password in it. */
export function publicUrl(input: string): URL | undefined {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return undefined;
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.port || url.password || url.username || url.href.length > ADDRESS_MOST) return undefined;
  url.hash = '';
  return url;
}

/** The networks this computer is in right now, as `address/bits`. */
export type Networks = () => readonly string[];
const ownNetworks: Networks = () => Object.values(networkInterfaces()).flatMap((list) => (list ?? []).flatMap(({ cidr }) => cidr ? [cidr] : []));

/** Devices at home have public addresses too with IPv6, so the networks this computer is in count as inside. */
function nearby(ip: string, networks: Networks) {
  const address = ipaddr.process(ip);
  return networks().some((cidr) => {
    const [own, bits] = ipaddr.parseCIDR(cidr);
    return own.kind() === address.kind() && address.match(own as ipaddr.IPv6, own.kind() === 'ipv6' ? Math.min(bits, HOME_BITS) : bits);
  });
}

/** Whether a numeric address is on the open internet, and not this computer or anything near it. */
export function publicAddress(ip: string, networks: Networks = ownNetworks) {
  try {
    const address = ipaddr.process(ip);
    // With IPv6 only this part is given out for the open internet. Old forms can hide an address of this computer in the rest.
    if (address.kind() === 'ipv6' && (address.toByteArray()[0]! & 0xe0) !== 0x20) return false;
    return address.range() === 'unicast' && ipaddr.parse(ip).range() !== 'ipv4Mapped' && !nearby(ip, networks);
  } catch {
    return false;
  }
}

export const hostOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();

/** Whether a host may be a place on the web, before it is looked up. A name without a dot is one of the network here. */
export function publicHost(host: string, networks: Networks = ownNetworks) {
  if (host.includes(':') || /^[\d.]+$/.test(host)) return publicAddress(host, networks);
  return host.includes('.') && !INSIDE.test(host);
}

export type Resolve = (host: string) => Promise<{ address: string; family: number }[]>;
const systemResolve: Resolve = (host) => lookup(host, { all: true });

/**
 * Where a host is, or nothing when any of its addresses is inside. Whoever connects has to use the address that comes back
 * and not look the name up again, as a second answer can be another one.
 */
export async function resolvePublic(host: string, signal?: AbortSignal, resolve: Resolve = systemResolve, networks: Networks = ownNetworks) {
  // Even the question where a name leads goes to another computer.
  refuseOffline();
  signal?.throwIfAborted();
  // The system can take far longer over a name than anyone waits.
  let leave = () => {};
  const stopped = new Promise<never>((_, reject) => {
    leave = () => reject(signal!.reason);
    signal?.addEventListener('abort', leave, { once: true });
  });
  try {
    const found = await Promise.race([resolve(host), stopped]);
    return found.length && found.every(({ address }) => publicAddress(address, networks)) ? found[0] : undefined;
  } finally {
    signal?.removeEventListener('abort', leave);
  }
}
