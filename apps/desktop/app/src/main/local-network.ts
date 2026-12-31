import { BlockList, isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { type CommandLine, ipcMain, type Session } from 'electron';
import { FIRST_PARTY_HOSTS } from './config.ts';
import { filterRequests } from './offline/gate.ts';

/** Addresses of this computer, its local networks and special uses. */
const LOCAL = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  LOCAL.addSubnet(address, bits, 'ipv4');
for (const [address, bits] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  // An old form of local address that some networks still use.
  ['fec0::', 10],
  ['ff00::', 8],
] as const)
  LOCAL.addSubnet(address, bits, 'ipv6');

/** For tests of network devices. Proxy tools also answer names with these. */
const DEVICE_TESTS = new BlockList();
DEVICE_TESTS.addSubnet('198.18.0.0', 15, 'ipv4');

/** Networks without IPv4 reach IPv4 addresses, written as two groups, here. */
const NAT64 = /^64:ff9b::(?:([0-9a-f]{1,4}):)?([0-9a-f]{1,4})$/i;
const LOCAL_NAME =
  /^(?:[^.]*|.*\.(?:localhost|local|internal|home\.arpa))\.?$/i;

export function isLocalAddress(address: string): boolean {
  const kind = isIP(address);
  if (kind === 0) return false;
  if (kind === 4) return LOCAL.check(address, 'ipv4');
  const embedded = NAT64.exec(address);
  if (!embedded) return LOCAL.check(address, 'ipv6');
  const [high, low] = [embedded[1] ?? '0', embedded[2] ?? '0'].map((group) =>
    Number.parseInt(group, 16)
  ) as [number, number];
  return LOCAL.check(
    [high >> 8, high & 255, low >> 8, low & 255].join('.'),
    'ipv4'
  );
}

/** Tunnels lead to a far network, and macOS doesn't count them as local. */
const TUNNEL = /^(?:utun|ipsec|ppp|tun|tap|wg)/;

/**
 * Whether an address is in a network this Mac is on now, also when the address
 * is public, as in most IPv6 networks at home. Read anew each time, because
 * the Mac moves between networks.
 */
export function isOnOwnNetwork(
  address: string,
  interfaces: ReturnType<typeof networkInterfaces> = networkInterfaces()
): boolean {
  const kind = isIP(address);
  if (kind === 0 || (kind === 4 && DEVICE_TESTS.check(address, 'ipv4')))
    return false;
  const own = new BlockList();
  for (const [name, entries = []] of Object.entries(interfaces)) {
    if (TUNNEL.test(name)) continue;
    for (const { cidr, family } of entries) {
      const [network, bits] = cidr?.split('/') ?? [];
      if (network && bits)
        own.addSubnet(
          network,
          Number(bits),
          family === 'IPv4' ? 'ipv4' : 'ipv6'
        );
    }
  }
  return own.check(address, kind === 4 ? 'ipv4' : 'ipv6');
}

/**
 * Whether a request would leave for this computer or a network it is on. The
 * address decides, and for a name also where the name leads.
 */
export async function isLocalTarget(
  raw: string,
  resolve: (host: string) => Promise<readonly string[]>,
  isNear: (address: string) => boolean = isOnOwnNetwork
): Promise<boolean> {
  if (!URL.canParse(raw)) return true;
  const url = new URL(raw);
  // Data, blobs and pages of the app itself use no network.
  if (!/^(?:https?|wss?|ftp):$/.test(url.protocol)) return false;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host))
    return (
      isLocalAddress(host) ||
      isNear(host) ||
      (isIP(host) === 4 && DEVICE_TESTS.check(host, 'ipv4'))
    );
  if (LOCAL_NAME.test(host)) return true;
  if (FIRST_PARTY_HOSTS.has(host)) return false;
  // Without an answer there is no address to reach.
  const addresses = await resolve(host).catch(() => []);
  return addresses.some(
    (address) => isLocalAddress(address) || isNear(address)
  );
}

/**
 * Chromium listens for devices nearby (Bonjour) from a page's first call on,
 * only to hide this Mac's own address behind an invented name. The first
 * device heard would make macOS ask the person. Pages here never offer that
 * address, see `setWebRTCIPHandlingPolicy`. Works only before the app is ready.
 */
export function neverListenForDevices(commandLine: CommandLine): void {
  commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');
}

let isAnswering = false;
/** A call names its other side in one step, so the guard waits for this. */
function answerPages(): void {
  if (isAnswering) return;
  isAnswering = true;
  ipcMain.on('network:is-near', (event, address: unknown) => {
    event.returnValue = typeof address !== 'string' || isOnOwnNetwork(address);
  });
}

/**
 * Keeps web pages off the local network, so macOS doesn't ask the person for
 * access to it. The web apps need public addresses only.
 */
export function keepOffLocalNetwork(session: Session): void {
  const resolve = async (host: string) =>
    (await session.resolveHost(host)).endpoints.map(({ address }) => address);
  filterRequests(session, ({ url }, answer) => {
    isLocalTarget(url, resolve).then(
      (cancel) => answer({ cancel }),
      () => answer({ cancel: true })
    );
  });
  answerPages();
  session.registerPreloadScript({
    type: 'frame',
    filePath: fileURLToPath(
      new URL('../preload/webrtc-guard.cjs', import.meta.url)
    ),
  });
}
