import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire, registerHooks } from 'node:module';
import test from 'node:test';
import {
  isLocalAddress,
  isLocalTarget,
  neverListenForDevices,
} from '../src/main/local-network.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});

const LOCAL = [
  '0.0.0.0',
  '10.1.2.3',
  '100.100.1.1',
  '127.0.0.1',
  '169.254.1.1',
  '172.16.0.1',
  '172.31.255.255',
  '192.168.1.1',
  '224.0.0.251',
  '255.255.255.255',
  '::',
  '::1',
  'fd00::1',
  'fe80::1',
  'ff02::fb',
  '::ffff:10.0.0.1',
  '::ffff:c0a8:101',
  '64:ff9b::c0a8:101',
  '64:ff9b::101',
];
const PUBLIC = [
  '1.1.1.1',
  '100.63.0.1',
  '100.128.0.1',
  '172.15.0.1',
  '172.32.0.1',
  '192.167.0.1',
  '223.255.255.255',
  '2606:4700::1111',
  '::ffff:1.1.1.1',
  // A public address, seen from a network without IPv4.
  '64:ff9b::101:101',
];

test('local and special addresses are told from public ones', () => {
  for (const address of LOCAL)
    assert.equal(isLocalAddress(address), true, address);
  for (const address of PUBLIC)
    assert.equal(isLocalAddress(address), false, address);
});

test('a request is judged by its address, its name and where it leads', async () => {
  const asked: string[] = [];
  const names: Record<string, string[]> = {
    'printer.example.com': ['192.168.1.9'],
    'both.example.com': ['1.1.1.1', '10.0.0.1'],
    'cdn.example.com': ['1.1.1.1', '2606:4700::1111'],
    // What a proxy tool on this Mac answers for every name.
    'proxied.example.com': ['198.18.0.7'],
  };
  const isLocal = (url: string) =>
    isLocalTarget(url, async (host) => {
      asked.push(host);
      const addresses = names[host];
      if (!addresses) throw new Error('No such name');
      return addresses;
    });
  for (const url of [
    'http://192.168.1.1/',
    'https://192.168.1.1:8443/a',
    'http://3232235777/',
    'http://0x7f.1/',
    'ws://127.0.0.1:9/',
    'wss://[fe80::1]/',
    'http://[::ffff:192.168.1.1]/',
    'https://198.18.0.1/',
    'http://localhost:3000/',
    'http://app.localhost/',
    'https://nas.local/',
    'https://nas.local./',
    'https://router/',
    'https://db.internal/',
    'https://tv.home.arpa/',
    'not an address',
  ])
    assert.equal(await isLocal(url), true, url);
  assert.equal(asked.length, 0);
  for (const url of ['https://printer.example.com/', 'wss://both.example.com/'])
    assert.equal(await isLocal(url), true, url);
  for (const url of [
    'https://cdn.example.com/a.js',
    'https://proxied.example.com/',
    'https://gone.example.com/',
    'https://1.1.1.1/',
    'https://tuturuuu.com/personal',
    'data:text/html,hello',
    'blob:https://tuturuuu.com/1',
  ])
    assert.equal(await isLocal(url), false, url);
  // Our own pages make most requests; they need no lookup.
  assert.equal(asked.includes('tuturuuu.com'), false);
});

test('calls reach public addresses and the servers of Meet only', async () => {
  const seen: Record<string, unknown[]> = {};
  const note = (name: string, value: unknown) => {
    seen[name] = [...(seen[name] ?? []), value];
  };
  class Native {
    constructor(config?: unknown) {
      note('new', config);
    }
    setConfiguration(config?: unknown) {
      note('new', config);
    }
    async addIceCandidate(candidate?: unknown) {
      note('candidate', candidate);
    }
    async setRemoteDescription(description: unknown) {
      note('description', description);
    }
  }
  const page = globalThis as unknown as {
    WebTransport?: unknown;
    RTCPeerConnection?: new (config?: unknown) => Native;
  };
  page.RTCPeerConnection = Native;
  page.WebTransport = Native;
  try {
    createRequire(import.meta.url)('../src/preload/webrtc-guard.cts');
    const Guarded = page.RTCPeerConnection;
    assert.notEqual(Guarded, Native);
    assert.equal('WebTransport' in page, false);
    assert.equal(Guarded.name, 'RTCPeerConnection');
    const meet = { iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] };
    const call = new Guarded(meet);
    assert.ok(call instanceof Native);
    new Guarded();
    call.setConfiguration({
      bundlePolicy: 'max-bundle',
      iceServers: [
        {
          username: 'u',
          urls: [
            'turns:turn.cloudflare.com:443?transport=tcp',
            'turn:192.168.1.1:3478',
            'stun:[fe80::1]:3478',
            'stun:[2606:4700::1111]:3478',
            'stun:nas.local',
          ],
        },
        { urls: 'stun:10.0.0.1' },
      ],
    });
    assert.deepEqual(seen.new, [
      { iceServers: [{ urls: ['stun:stun.cloudflare.com:3478'] }] },
      undefined,
      {
        bundlePolicy: 'max-bundle',
        iceServers: [
          {
            username: 'u',
            urls: [
              'turns:turn.cloudflare.com:443?transport=tcp',
              'stun:[2606:4700::1111]:3478',
            ],
          },
        ],
      },
    ]);

    const line = (address: string) =>
      `candidate:1 1 udp 2122260223 ${address} 5000 typ host`;
    for (const address of [...LOCAL, 'a1b2.local', '1.1.1.1'])
      await call.addIceCandidate({ candidate: line(address) });
    await call.addIceCandidate({ candidate: '' });
    await call.addIceCandidate();
    assert.deepEqual(seen.candidate, [
      { candidate: line('1.1.1.1') },
      { candidate: '' },
      undefined,
    ]);

    for (const end of ['\r\n', '\n'])
      await call.setRemoteDescription({
        type: 'answer',
        sdp: [
          'v=0',
          `a=${line('192.168.1.1')}`,
          `a=${line('1.1.1.1')}`,
          'a=mid:0',
          '',
        ].join(end),
      });
    await call.setRemoteDescription({ type: 'rollback' });
    assert.deepEqual(seen.description, [
      ...['\r\n', '\n'].map((end) => ({
        type: 'answer',
        sdp: ['v=0', `a=${line('1.1.1.1')}`, 'a=mid:0', ''].join(end),
      })),
      { type: 'rollback' },
    ]);
  } finally {
    delete page.RTCPeerConnection;
  }
});

test('a call never listens for devices nearby', async () => {
  const added: string[][] = [];
  neverListenForDevices({
    appendSwitch: (...given: string[]) => added.push(given),
  } as unknown as Electron.CommandLine);
  assert.deepEqual(added, [['disable-features', 'WebRtcHideLocalIpsWithMdns']]);
  // Chromium reads its features once, before the app is ready.
  const main = await readFile(
    new URL('../src/main/main.ts', import.meta.url),
    'utf8'
  );
  const at = main.indexOf('\nneverListenForDevices(app.commandLine);');
  assert.ok(at > 0 && at < main.indexOf('app.whenReady()'));
});
