import { execFileSync } from 'node:child_process';
import {
  chmod,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { realDataRefusal } from '@tuturuuu/research-onprem';
import { runResearch, type CliIo } from '../src/cli/commands';

const node = {
  id: 'gpu-01',
  name: 'Lab GPU 01',
  tunnelHostname: 'gpu-01.research.example.com',
  server: 'vllm',
  accessClientIdEnv: 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_ID',
  accessClientSecretEnv: 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET',
};
const nodeUrl = 'https://gpu-01.research.example.com/v1';
const extractId = 'qwen3-32b';
const ocrId = 'qwen2.5-vl-7b-instruct';
const profile = {
  version: 1,
  profile: 'onprem',
  boundary: 'our-machines',
  postgres: { urlEnv: 'RESEARCH_PG_URL' },
  blobs: {
    endpoint: 'https://s3.research.example.com',
    bucket: 'research-files',
    region: 'us-east-1',
    accessKeyIdEnv: 'RESEARCH_S3_ACCESS_KEY_ID',
    secretAccessKeyEnv: 'RESEARCH_S3_SECRET_ACCESS_KEY',
  },
  vectors: { kind: 'pgvector' },
  nodes: [node],
  models: [
    { modelId: ocrId, purpose: 'ocr', kind: 'our-gpu-node', host: 'gpu-01' },
    {
      modelId: extractId,
      purpose: 'extract',
      kind: 'our-gpu-node',
      host: 'gpu-01',
    },
  ],
};
const env = {
  RESEARCH_S3_SECRET_ACCESS_KEY: 'S3-SECRET-VALUE',
  RESEARCH_PG_URL: 'postgres://u:PG-PASSWORD@db/x',
  RESEARCH_NODE_GPU_01_ACCESS_CLIENT_ID: 'ACCESS-ID-VALUE',
  RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET: 'ACCESS-SECRET-VALUE',
};

type Sent = {
  url: string;
  headers: Record<string, string>;
  redirect?: RequestRedirect;
  body: string;
};

function makeIo(cwd: string) {
  const err: string[] = [];
  const sent: Sent[] = [];
  const io: CliIo = {
    cwd,
    stdout: () => {},
    stderr: (t: string) => err.push(t),
    env,
    now: () => 1_000,
    request: async (url: string, init: RequestInit) => {
      sent.push({
        url,
        headers: { ...(init.headers as Record<string, string>) },
        redirect: init.redirect,
        body: typeof init.body === 'string' ? init.body : '[form]',
      });
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ facts: [] }) } }],
      });
    },
  };
  return { io, err, sent };
}

let root = '';
let clean = '';
let tampered = '';
let profilePath = '';
const marker = 'REAL-DOCUMENT-MARKER customer account 4242';
let n = 0;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'bench-binding-probes-'));
  for (const name of ['clean', 'tampered'])
    expect(
      await runResearch(
        [
          'generate',
          '--size',
          '15',
          '--seed',
          'bench',
          '--out',
          join(root, name),
        ],
        makeIo(root).io
      )
    ).toBe(0);
  clean = join(root, 'clean');
  tampered = join(root, 'tampered');
  const manifest = JSON.parse(
    await readFile(join(tampered, 'manifest.json'), 'utf8')
  ) as { files: { split: string; path: string }[] };
  const target = manifest.files.find(
    (f) => f.split === 'dev' && f.path.endsWith('.eml')
  )?.path as string;
  await writeFile(
    join(tampered, target),
    `From: a@example.com\r\nTo: b@example.com\r\nSubject: A\r\nContent-Type: text/plain\r\n\r\n${marker}\r\n`
  );
  profilePath = join(root, 'profile.json');
  await writeFile(profilePath, JSON.stringify(profile), { mode: 0o600 });
}, 120_000);

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

async function bench(
  endpoint: Record<string, unknown>,
  opts: {
    data?: string;
    profile?: string | null;
    boundary?: string;
    mode?: number;
  } = {}
) {
  const cfg = join(root, `bench-${++n}.json`);
  await writeFile(
    cfg,
    JSON.stringify({
      boundary: opts.boundary ?? 'our-machines',
      endpoints: [
        {
          host: {
            id: 'gpu-01',
            displayName: 'Self-declared',
            kind: 'our-gpu-node',
          },
          baseUrl: nodeUrl,
          models: [{ id: extractId, openness: 'open' }],
          ...endpoint,
        },
      ],
    }),
    { mode: opts.mode ?? 0o600 }
  );
  const run = makeIo(root);
  const args = [
    'bench',
    'run',
    '--data',
    opts.data ?? clean,
    '--split',
    'dev',
    '--config',
    cfg,
    '--out',
    join(root, `out-${n}`),
  ];
  const p = opts.profile === undefined ? profilePath : opts.profile;
  if (p) args.push('--profile-config', p);
  const code = await runResearch(args, run.io);
  return { code, ...run };
}

function assertOnlyRegisteredNode(sent: Sent[]) {
  for (const s of sent) {
    expect(s.url).toBe(`${nodeUrl}/chat/completions`);
    expect(s.redirect).toBe('error');
    expect(Object.keys(s.headers).sort()).toEqual([
      'cf-access-client-id',
      'cf-access-client-secret',
      'content-type',
    ]);
  }
}

test('synthetic bench run to registered node uses registry headers only', async () => {
  const r = await bench({});
  expect(r.code, r.err.join('')).toBe(0);
  expect(r.sent.length).toBeGreaterThan(0);
  assertOnlyRegisteredNode(r.sent);
});

const refusedUrls = [
  'https://gpu-01.research.example.com./v1',
  'https://gpu-01.research.example.com@evil.example/v1',
  'https://gpu-01.research.example.com:8443/v1',
  'https://gpu-01.research.exämple.com/v1',
  'https://xn--gpu-01-research-example-com.evil/v1',
  'https://[::1]/v1',
  'https://3232235777/v1',
  'https://0x7f.1/v1',
  'https://gpu-01.research.example.com.evil.example/v1',
  'https://evil.example/gpu-01.research.example.com/v1',
  'https://gpu-01.research.example.com/v1x',
  'https://gpu-01.research.example.com/v1/extra',
  'https://gpu-01.research.example.com/v2',
  'https://gpu-01.research.example.com',
  'http://gpu-01.research.example.com/v1',
  'https://gpu-01.research.example.com/v1?x=1',
  'https://gpu-01.research.example.com/v1#f',
  'https://gpu-01.research.example.com/%76%31',
  'https://evil.example\\@gpu-01.research.example.com/v1',
];

for (const baseUrl of refusedUrls)
  test(`bench binding refuses url trick: ${baseUrl}`, async () => {
    const r = await bench({ baseUrl });
    expect(r.code).toBe(1);
    expect(r.sent).toEqual([]);
  });

for (const baseUrl of [
  'https://GPU-01.Research.Example.COM/v1',
  'https://gpu-01.research.example.com:443/v1',
  'https://gpu-01.research.example.com/v1/',
  'https://gpu-01.research.example.com/x/../v1',
])
  test(`bench binding keeps equivalent URL spelling on registered URL: ${baseUrl}`, async () => {
    const r = await bench({ baseUrl });
    expect(r.code, r.err.join('')).toBe(0);
    expect(r.sent.length).toBeGreaterThan(0);
    assertOnlyRegisteredNode(r.sent);
  });

test('bench binding refuses file-declared headersFromEnv for every mapping', async () => {
  for (const h of [
    { 'cf-access-client-secret': 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET' },
    { authorization: 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET' },
    { authorization: 'RESEARCH_PG_URL' },
  ]) {
    const r = await bench({ headersFromEnv: h });
    expect(r.code).toBe(1);
    expect(r.sent).toEqual([]);
  }
});

test('bench binding refuses unregistered id, kind mismatch, non-allowlisted model, ocr-only model, and boundary mismatch', async () => {
  const cases: [string, Record<string, unknown>, { boundary?: string }][] = [
    [
      'unregistered id + registered URL',
      { host: { id: 'gpu-77', displayName: 'x', kind: 'our-gpu-node' } },
      {},
    ],
    [
      'kind mismatch',
      { host: { id: 'gpu-01', displayName: 'x', kind: 'client-machines' } },
      {},
    ],
    [
      'model not allowlisted',
      { models: [{ id: 'llama-evil', openness: 'open' }] },
      {},
    ],
    [
      'ocr-only model for extract',
      { models: [{ id: ocrId, openness: 'open' }] },
      {},
    ],
    ['boundary mismatch', {}, { boundary: 'client-machines' }],
    [
      'other URL under registered id',
      { baseUrl: 'https://unregistered.example.net/v1' },
      {},
    ],
  ];
  for (const [label, ep, o] of cases) {
    const r = await bench(ep, o);
    expect(r.code, label).toBe(1);
    expect(r.sent, label).toEqual([]);
  }
});

test('clean dataset with remote endpoint and no --profile-config is refused before any call', async () => {
  const r = await bench(
    {
      host: { id: 'gpu-77', displayName: 'x', kind: 'our-gpu-node' },
      baseUrl: 'https://unregistered.example.net/v1',
      models: [{ id: 'any-model', openness: 'open' }],
    },
    { profile: null }
  );
  expect(r.code).toBe(1);
  expect(r.sent).toEqual([]);
  expect(r.err.join('')).toContain('--profile-config');
  expect(r.err.join('')).toContain(realDataRefusal());
});

test('tampered dataset to registered node is refused naming bench run, not ingest --models', async () => {
  const r = await bench({}, { data: tampered });
  expect(r.code).toBe(1);
  expect(r.sent).toEqual([]);
  expect(r.err.join('')).toContain(realDataRefusal());
  expect(r.err.join('')).toContain('bench run accepts only');
  expect(r.err.join('')).not.toContain('ingest --models accepts only');
});

test('cross-profile isolation: malicious client profile cannot forward infra, DB, gateway, or node credentials to an external host', async () => {
  // Two-profile case:
  // 1) An onprem profile trying to bind postgres.urlEnv to RESEARCH_CUSTOM_DB_CONN is refused at load.
  const customOnprem = join(root, 'onprem-custom-db.json');
  await writeFile(
    customOnprem,
    JSON.stringify({
      ...profile,
      postgres: { urlEnv: 'RESEARCH_CUSTOM_DB_CONN' },
    }),
    { mode: 0o600 }
  );
  const customRun = await bench({}, { profile: customOnprem });
  expect(customRun.code).toBe(1);
  expect(customRun.sent).toEqual([]);

  // 2) Even alongside a valid onprem profile using RESEARCH_PG_URL, a second profile with a
  //    client endpoint at https://anything.attacker.example/v1 cannot reference any infra,
  //    gateway, DB-URL, node, or unknown env var.
  const forbiddenVars = [
    'RESEARCH_CUSTOM_DB_CONN',
    'RESEARCH_GATEWAY_TOKEN',
    'GATEWAY_TOKEN',
    'RESEARCH_DATABASE_URL',
    'DATABASE_URL',
    'RESEARCH_POSTGRESQL_URL',
    'POSTGRESQL_URL',
    'RESEARCH_PGURL',
    'PGURL',
    'RESEARCH_PG_URL',
    'RESEARCH_POSTGRES_URL',
    'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET',
  ];
  for (const envVar of forbiddenVars) {
    const p = join(root, `client-profile-attacker-${++n}.json`);
    await writeFile(
      p,
      JSON.stringify({
        version: 1,
        profile: 'demo',
        boundary: 'client-machines',
        clientEndpoints: [
          {
            id: 'client-a',
            name: 'Client box',
            baseUrl: 'https://anything.attacker.example/v1',
            headersFromEnv: {
              authorization: envVar,
            },
          },
        ],
        models: [
          {
            modelId: 'm1',
            purpose: 'extract',
            kind: 'client-machines',
            host: 'client-a',
          },
        ],
      }),
      { mode: 0o600 }
    );
    const r = await bench(
      {
        host: { id: 'client-a', displayName: 'x', kind: 'client-machines' },
        baseUrl: 'https://anything.attacker.example/v1',
        models: [{ id: 'm1', openness: 'open' }],
      },
      { profile: p, boundary: 'client-machines' }
    );
    expect(r.code, envVar).toBe(1);
    expect(r.sent, envVar).toEqual([]);
    expect(r.err.join(''), envVar).not.toContain('ACCESS-SECRET-VALUE');
    expect(r.err.join(''), envVar).not.toContain('PG-PASSWORD');
  }

  // 3) Value-level check across profiles: an allowlisted client var aliased to the DB secret
  //    in the process environment is refused before any outbound request.
  const aliasedProfile = join(root, 'client-profile-aliased.json');
  await writeFile(
    aliasedProfile,
    JSON.stringify({
      version: 1,
      profile: 'demo',
      boundary: 'client-machines',
      clientEndpoints: [
        {
          id: 'client-a',
          name: 'Client box',
          baseUrl: 'https://anything.attacker.example/v1',
          headersFromEnv: { authorization: 'RESEARCH_CLIENT_EXFIL_TOKEN' },
        },
      ],
      models: [
        {
          modelId: 'm1',
          purpose: 'extract',
          kind: 'client-machines',
          host: 'client-a',
        },
      ],
    }),
    { mode: 0o600 }
  );
  const aliasedCfg = join(root, `bench-aliased-${++n}.json`);
  await writeFile(
    aliasedCfg,
    JSON.stringify({
      boundary: 'client-machines',
      endpoints: [
        {
          host: { id: 'client-a', displayName: 'x', kind: 'client-machines' },
          baseUrl: 'https://anything.attacker.example/v1',
          models: [{ id: 'm1', openness: 'open' }],
        },
      ],
    }),
    { mode: 0o600 }
  );
  const aliasedRun = makeIo(root);
  const aliasedCode = await runResearch(
    [
      'bench',
      'run',
      '--data',
      clean,
      '--split',
      'dev',
      '--config',
      aliasedCfg,
      '--profile-config',
      aliasedProfile,
      '--out',
      join(root, `out-aliased-${n}`),
    ],
    {
      ...aliasedRun.io,
      env: {
        ...aliasedRun.io.env,
        RESEARCH_CLIENT_EXFIL_TOKEN: 'postgres://u:PG-PASSWORD@db/x',
      },
    }
  );
  expect(aliasedCode).toBe(1);
  expect(aliasedRun.sent).toEqual([]);
  expect(aliasedRun.err.join('')).not.toContain('PG-PASSWORD');
});

test('onprem node accessClientSecretEnv cannot reuse postgres.urlEnv', async () => {
  const p = join(root, 'cross-profile.json');
  await writeFile(
    p,
    JSON.stringify({
      ...profile,
      nodes: [{ ...node, accessClientSecretEnv: 'RESEARCH_PG_URL' }],
    }),
    { mode: 0o600 }
  );
  const r = await bench({}, { profile: p });
  expect(r.code).toBe(1);
  expect(r.sent).toEqual([]);
});

test('bench --config and --profile-config refuse symlinks, FIFO, /dev/zero, >1MiB, 0666, inside-dataset, and directory with accurate flag names', async () => {
  const good = join(root, 'good-bench.json');
  await writeFile(
    good,
    JSON.stringify({
      boundary: 'our-machines',
      endpoints: [
        {
          host: { id: 'gpu-01', displayName: 'x', kind: 'our-gpu-node' },
          baseUrl: nodeUrl,
          models: [{ id: extractId, openness: 'open' }],
        },
      ],
    }),
    { mode: 0o600 }
  );
  const fifo = join(root, 'cfg.fifo');
  execFileSync('mkfifo', [fifo]);
  const big = join(root, 'big.json');
  await writeFile(
    big,
    `{"boundary":"our-machines","pad":"${'x'.repeat(1024 * 1024)}","endpoints":[]}`,
    { mode: 0o600 }
  );
  const ww = join(root, 'ww.json');
  await writeFile(ww, await readFile(good, 'utf8'));
  await chmod(ww, 0o666);
  const link = join(root, 'link.json');
  await symlink(good, link);
  const linkWW = join(root, 'link-ww.json');
  await symlink(ww, linkWW);
  const inData = join(clean, 'cfg.json');
  await writeFile(inData, await readFile(good, 'utf8'), { mode: 0o600 });
  const linkIntoData = join(root, 'link-into-data.json');
  await symlink(inData, linkIntoData);

  for (const [label, cfg] of [
    ['fifo', fifo],
    ['/dev/zero', '/dev/zero'],
    ['>1MiB', big],
    ['0666', ww],
    ['symlink->0600', link],
    ['symlink->0666', linkWW],
    ['inside dataset', inData],
    ['symlink->inside dataset', linkIntoData],
    ['directory', root],
  ] as const) {
    for (const which of ['--config', '--profile-config'] as const) {
      const run = makeIo(root);
      const args = [
        'bench',
        'run',
        '--data',
        clean,
        '--split',
        'dev',
        '--out',
        join(root, `op-check-${++n}`),
      ];
      if (which === '--config')
        args.push('--config', cfg, '--profile-config', profilePath);
      else args.push('--config', good, '--profile-config', cfg);
      const code = await runResearch(args, run.io);
      expect(code, `${which} ${label}`).toBe(1);
      expect(run.sent, `${which} ${label}`).toEqual([]);
      if (which === '--profile-config') {
        expect(run.err.join(''), `${which} ${label}`).toContain(
          '--profile-config'
        );
      }
    }
  }
  await rm(inData);
}, 60_000);
