import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire, registerHooks } from 'node:module';
import test from 'node:test';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const {
  isLocalAddress,
  isLocalTarget,
  isOnOwnNetwork,
  keepOffLocalNetwork,
  neverListenForDevices,
} = await import('../src/main/local-network.ts');
const { ipcMain, ipcRenderer } = await import('./fake-electron.ts');

/** A Mac at home with public IPv6 addresses, a tunnel and a proxy tool. */
const AT_HOME = Object.fromEntries(
  [
    ['lo0', '::1/128', 'IPv6'],
    ['en0', '192.168.1.5/24', 'IPv4'],
    ['en0', '2001:db8:1:1::10/64', 'IPv6'],
    ['en5', '198.18.0.1/15', 'IPv4'],
    ['utun4', '2001:db8:9::1/48', 'IPv6'],
  ].reduce(
    (cards, [name = '', cidr = '', family]) =>
      cards.set(name, [...(cards.get(name) ?? []), { cidr, family }]),
    new Map<string, object[]>()
  )
) as unknown as Parameters<typeof isOnOwnNetwork>[1];

test('a public address in a network of this Mac counts as near', async () => {
  const isNear = (address: string) => isOnOwnNetwork(address, AT_HOME);
  for (const address of [
    '2001:db8:1:1::99',
    '2001:db8:1:1::10',
    '2001:0DB8:0001:0001:ffff::1',
    '192.168.1.77',
  ])
    assert.equal(isNear(address), true, address);
  for (const address of [
    '2001:db8:1:2::99',
    '2606:4700::1111',
    '1.1.1.1',
    // Behind a tunnel, and what a proxy tool answers for every name.
    '2001:db8:9::5',
    '198.18.0.7',
    'nas.local',
    '',
  ])
    assert.equal(isNear(address), false, address);

  const names: Record<string, string[]> = {
    'camera.example.com': ['2001:db8:1:1::99'],
    'cdn.example.com': ['2606:4700::1111'],
  };
  const isLocal = (url: string) =>
    isLocalTarget(url, async (host) => names[host] ?? [], isNear);
  for (const url of [
    'https://[2001:db8:1:1::99]/',
    'wss://[2001:db8:1:1::99]:9/',
    'https://camera.example.com/a.png',
  ])
    assert.equal(await isLocal(url), true, url);
  for (const url of [
    'https://[2001:db8:1:2::99]/',
    'https://cdn.example.com/a.png',
  ])
    assert.equal(await isLocal(url), false, url);
});

test('the guard in the page gets a clear answer from the app', () => {
  keepOffLocalNetwork({
    webRequest: { onBeforeRequest() {} },
    registerPreloadScript() {},
  } as unknown as Electron.Session);
  const ask = (address?: unknown) => {
    const event: { returnValue?: unknown } = {};
    ipcMain.emit('network:is-near', event, address);
    return event.returnValue;
  };
  assert.equal(ask('::1'), true);
  assert.equal(ask('2606:4700::1111'), false);
  for (const nonsense of [undefined, 7, ['2606:4700::1111']])
    assert.equal(ask(nonsense), true);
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
  'fec0::1',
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
  assert.deepEqual(asked, [
    'printer.example.com',
    'both.example.com',
    'cdn.example.com',
    'proxied.example.com',
    'gone.example.com',
  ]);
});

test('calls reach far public addresses and the servers of Meet only', async () => {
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
  // What the main process says. No answer at all counts as near.
  const answers: Record<string, unknown> = {
    '1.1.1.1': false,
    '2606:4700::1111': false,
    '2001:db8:1:1::99': true,
  };
  ipcRenderer.sendSync = (channel, address) =>
    channel === 'network:is-near' ? answers[String(address)] : undefined;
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
            urls: ['turns:turn.cloudflare.com:443?transport=tcp'],
          },
        ],
      },
    ]);

    const line = (address: string) =>
      `candidate:1 1 udp 2122260223 ${address} 5000 typ host`;
    for (const address of [
      ...LOCAL,
      'a1b2.local',
      '2001:db8:1:1::99',
      '9.9.9.9',
      '1.1.1.1',
      '2606:4700::1111',
    ])
      await call.addIceCandidate({ candidate: line(address) });
    await call.addIceCandidate({ candidate: '' });
    await call.addIceCandidate();
    assert.deepEqual(seen.candidate, [
      { candidate: line('1.1.1.1') },
      { candidate: line('2606:4700::1111') },
      { candidate: '' },
      undefined,
    ]);

    for (const end of ['\r\n', '\n'])
      await call.setRemoteDescription({
        type: 'answer',
        sdp: [
          'v=0',
          `a=${line('192.168.1.1')}`,
          `a=${line('2001:db8:1:1::99')}`,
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
  assert.ok(at > 0 && at < main.search(/\bapp\s*\.\s*whenReady\s*\(\s*\)/));
});
