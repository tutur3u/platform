// Keeps this Mac away from the real website while `address.mjs` stands in for
// it. The updater of macOS follows the HTTPS record of the name, which carries
// the public addresses, so the DNS answer has to be ours and those addresses are
// closed as well. `open` takes the rules back and looks whether it worked.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { connect, isIP, isIPv6 } from 'node:net';
import { isThere, run, until } from '../desktop-canary/signed-use/mac.mjs';
import { hintsOf, recordIn, tokenIn } from './proof.mjs';

/** Beside the rules of macOS, in a place that they leave for more. */
const ANCHOR = 'com.apple/stable-check';

/** Also what a command says when it finds nothing and ends with an error. */
export function said(command, ...args) {
  const { error, status, stdout, stderr } = spawnSync(command, args, {
    encoding: 'utf8',
    env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
    killSignal: 'SIGKILL',
    timeout: 30_000,
  });
  if (error) throw error;
  return { status, stdout, stderr };
}

export const canConnect = (host) =>
  new Promise((resolve) => {
    const socket = connect({ host, port: 443, timeout: 3000 });
    const end = (is) => {
      socket.destroy();
      resolve(is);
    };
    socket.on('connect', () => end(true));
    socket.on('error', () => end(false));
    socket.on('timeout', () => end(false));
  });

/** `dig` asks the usual server and does not read the hosts file. */
export function publicAddresses(host) {
  const dig = (type) => said('dig', '+short', host, type).stdout;
  const plain = ['A', 'AAAA'].flatMap((type) => dig(type).split('\n'));
  const found = [...plain, ...hintsOf(dig('TYPE65'))].filter((one) =>
    isIP(one)
  );
  // One address can be written in two ways.
  const short = (one) =>
    isIPv6(one) ? new URL(`http://[${one}]`).hostname.slice(1, -1) : one;
  return [...new Set(found.map(short))];
}

/** What macOS itself says. `dns-sd` never ends by itself. */
export const httpsRecord = (host) =>
  recordIn(
    spawnSync('/usr/bin/dns-sd', ['-Q', host, '65'], {
      encoding: 'utf8',
      killSignal: 'SIGKILL',
      timeout: 3000,
    }).stdout ?? ''
  );

const pf = (...args) => said('sudo', '-n', 'pfctl', ...args);
const rules = () => pf('-a', ANCHOR, '-v', '-s', 'rules').stdout;
const isOn = () => /^Status: Enabled/mu.test(pf('-s', 'info').stdout);
const hasPlace = () =>
  pf('-s', 'rules').stdout.includes('anchor "com.apple/*"');
/** How many packets to the public addresses were stopped so far. */
export const stopped = () =>
  [...rules().matchAll(/ Packets: (\d+)/gu)].reduce(
    (sum, [, one]) => sum + Number(one),
    0
  );

/** `kept` is the file that says how `open` puts everything back. */
export async function close(addresses, kept) {
  const reached = [];
  for (const one of addresses) if (await canConnect(one)) reached.push(one);
  if (!reached.some((one) => !isIPv6(one)))
    throw new Error('No public address answers');
  const state = { reached, wasOn: isOn(), token: null };
  const keep = () => writeFileSync(kept, JSON.stringify(state));
  keep();
  // Where nothing is loaded yet, the rules of macOS come first.
  if (!hasPlace()) run('sudo', '-n', 'pfctl', '-f', '/etc/pf.conf');
  if (!hasPlace()) throw new Error('macOS has no place for more rules');
  const file = `${kept}.rules`;
  writeFileSync(
    file,
    `block return out quick proto { tcp udp } from any to { ${addresses.join(' ')} }\n`
  );
  // Without its optimizer, `pfctl` keeps one rule for each address.
  run('sudo', '-n', 'pfctl', '-a', ANCHOR, '-o', 'none', '-f', file);
  const { stdout, stderr } = pf('-E');
  state.token = tokenIn(`${stdout}\n${stderr}`);
  keep();
  if (!state.token) throw new Error('The rules cannot be taken back');
  const lines = rules().match(/^block return out quick /gmu)?.length;
  if (!isOn() || lines !== addresses.length * 2)
    throw new Error('The rules are not there');
  for (const one of reached)
    if (await canConnect(one))
      throw new Error('A public address still answers');
}

export async function open(kept) {
  if (!isThere(kept)) return;
  const { reached, wasOn, token } = JSON.parse(readFileSync(kept, 'utf8'));
  run('sudo', '-n', 'pfctl', '-a', ANCHOR, '-F', 'rules');
  if (token && isOn()) pf('-X', token);
  if (rules().trim() || isOn() !== wasOn)
    throw new Error('The rules are still there');
  const answers = async () => {
    for (const one of reached) if (!(await canConnect(one))) return false;
    return true;
  };
  if (!(await until(20, answers)))
    throw new Error('A public address does not answer again');
}
