import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { readCommittedConfig } from '../active-app-mounts.mjs';
import { deployConfig } from './gateway-deploy-config.mjs';
import {
  checkDormant,
  checkGatewayDeployConfig,
  checkWebRoutingSource,
  DORMANT_URLS,
  dormancyReadback,
} from './research-dormancy-readback.mjs';

const families = JSON.parse(
  readFileSync(
    new URL(
      '../../apps/web/cloudflare/opennext/families.json',
      import.meta.url
    ),
    'utf8'
  )
);
const deployEnv = {
  WEB_ORIGIN: 'https://web.example.vercel.app',
  MARKETING_ORIGIN: 'https://marketing.example.workers.dev',
  GATEWAY_WEB_FAMILIES: '',
};
const liveGateway = [
  ...['WEB_ORIGIN', 'MARKETING_ORIGIN'].map((name) => ({
    type: 'plain_text',
    name,
    text: deployEnv[name],
  })),
  { type: 'secret_text', name: 'TRUSTED_PROXY_ORIGIN_SECRET' },
  { type: 'plain_text', name: 'RESEARCH_ROUTING_ENABLED', text: 'true' },
];
/** The deploy config CI builds from the committed gateway config. */
function builtGatewayConfig(vars = {}) {
  const committed = readCommittedConfig(false);
  return deployConfig(
    { ...committed, vars: { ...committed.vars, ...vars } },
    liveGateway,
    families,
    deployEnv
  );
}
const webRouting = readFileSync(
  new URL('../../apps/web/src/lib/research-routing.ts', import.meta.url),
  'utf8'
);
const inputs = {
  readVersion: async () => version,
  readGatewayConfig: async () => builtGatewayConfig(),
  readWebRouting: async () => webRouting,
};

const version = {
  result: {
    resources: {
      bindings: [
        { name: 'ASSETS', type: 'assets' },
        { name: 'TUTURUUU_NOINDEX', type: 'plain_text', text: '1' },
      ],
    },
  },
};

/** Web's answers on a gateway without the Research mount. */
const web = async (url) => {
  const { pathname } = new URL(url);
  if (pathname === '/en/labs/research' || pathname === '/vi/labs/research/x')
    return {
      status: 307,
      headers: {},
      location: `https://tuturuuu.com/login?returnUrl=${encodeURIComponent(url)}`,
      text: '',
    };
  return { status: 404, headers: { 'x-gateway-cache': 'BYPASS' }, text: '' };
};

describe('Research dormancy readback', () => {
  it('passes a dormant deployment and checks every Research surface', async () => {
    const receipt = await dormancyReadback({ read: web, ...inputs });
    assert.equal(receipt.ok, true, JSON.stringify(receipt.checks, null, 2));
    assert.deepEqual(
      receipt.checks.map((check) => check.name),
      [
        'worker-bindings',
        'gateway-deploy-config',
        'web-routing-constant',
        ...DORMANT_URLS.map((url) => `dormant ${url}`),
      ]
    );
    for (const path of [
      '/research',
      '/research/',
      '/research/login?next=%2Fresearch%2Fen',
      '/research/assets/index.js',
      '/research/api/build-info',
      '/research/api/csp-report',
      '/Research',
      '/RESEARCH/x',
      '/research%2Fx',
      '/research.json',
      '/researchX',
      '/en/labs/research',
      '/vi/labs/research/x',
    ])
      assert.ok(DORMANT_URLS.includes(`https://tuturuuu.com${path}`), path);
    for (const path of ['/', '/x'])
      assert.ok(DORMANT_URLS.includes(`https://research.tuturuuu.com${path}`));
  });

  it('accepts the provisioned SR-4 secrets before routing turns on', async () => {
    const receipt = await dormancyReadback({
      read: web,
      ...inputs,
      readVersion: async () => ({
        result: {
          resources: {
            bindings: [
              ...version.result.resources.bindings,
              { name: 'NEXT_PUBLIC_SUPABASE_URL', type: 'secret_text' },
              {
                name: 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
                type: 'secret_text',
              },
              { name: 'SUPABASE_SECRET_KEY', type: 'secret_text' },
            ],
          },
        },
      }),
    });
    assert.deepEqual(
      receipt.checks.filter((check) => !check.ok).map((check) => check.name),
      []
    );
  });

  it('fails when the Worker gains a binding', async () => {
    const receipt = await dormancyReadback({
      read: web,
      ...inputs,
      readVersion: async () => ({
        result: {
          resources: {
            bindings: [
              ...version.result.resources.bindings,
              { name: 'DB', type: 'd1' },
            ],
          },
        },
      }),
    });
    assert.deepEqual(
      receipt.checks.filter((check) => !check.ok).map((check) => check.name),
      ['worker-bindings']
    );
  });

  it('fails on each missing input', async () => {
    for (const missing of Object.keys(inputs)) {
      const receipt = await dormancyReadback({
        read: web,
        ...inputs,
        [missing]: undefined,
      });
      assert.equal(receipt.ok, false, missing);
      assert.equal(
        receipt.checks.filter((check) => !check.ok).length,
        1,
        missing
      );
    }
  });

  it('reads the switch off from the built deploy config despite a live override', () => {
    const config = builtGatewayConfig();
    assert.equal(config.vars.RESEARCH_ROUTING_ENABLED, 'false');
    assert.deepEqual(checkGatewayDeployConfig(config), []);
  });

  it('flags a built gateway config that could route to Research', () => {
    for (const [config, problem] of [
      [
        { vars: { RESEARCH_ROUTING_ENABLED: 'true' } },
        'gateway RESEARCH_ROUTING_ENABLED is "true", not "false"',
      ],
      [
        { vars: {} },
        'gateway RESEARCH_ROUTING_ENABLED is undefined, not "false"',
      ],
      [
        {
          vars: {
            RESEARCH_ROUTING_ENABLED: 'false',
            GATEWAY_MOUNTED_PATHS: '/ai,/research/*',
          },
        },
        'gateway mounts /research/*',
      ],
      [
        {
          vars: { RESEARCH_ROUTING_ENABLED: 'false' },
          services: [{ binding: 'MOUNT_X', service: 'tuturuuu-research' }],
        },
        'gateway binds MOUNT_X to tuturuuu-research',
      ],
    ])
      assert.ok(checkGatewayDeployConfig(config).includes(problem), problem);
  });

  it('requires the Web routing constant to be false', () => {
    assert.deepEqual(checkWebRoutingSource(webRouting), []);
    assert.deepEqual(
      checkWebRoutingSource(
        webRouting.replace(
          'RESEARCH_ROUTING_ENABLED: boolean = false;',
          'RESEARCH_ROUTING_ENABLED: boolean = true;'
        )
      ),
      ['Web RESEARCH_ROUTING_ENABLED is not the constant false']
    );
  });

  for (const [name, response, problem] of [
    [
      'a mounted Worker answer',
      { status: 404, headers: { 'x-gateway-cache': 'MOUNT' } },
      'answered by a mounted app Worker',
    ],
    [
      'a redirect into Research',
      { status: 308, location: 'https://tuturuuu.com/research/en' },
      'redirects into Research: https://tuturuuu.com/research/en',
    ],
    [
      "Research's sign-in handoff",
      {
        status: 307,
        location:
          'https://tuturuuu.com/login?returnUrl=https%3A%2F%2Ftuturuuu.com%2Fverify-token&nextUrl=%2Fresearch%2Fen',
      },
      'signs in back into Research: https://tuturuuu.com/login?returnUrl=https%3A%2F%2Ftuturuuu.com%2Fverify-token&nextUrl=%2Fresearch%2Fen',
    ],
    [
      "Research's build-info",
      { status: 200, text: JSON.stringify({ appName: 'research' }) },
      'serves the Research build-info',
    ],
  ])
    it(`flags ${name}`, async () => {
      assert.ok(checkDormant(response).includes(problem));
      const receipt = await dormancyReadback({
        read: async (url) =>
          url === 'https://tuturuuu.com/research' ? response : web(url),
        ...inputs,
      });
      assert.deepEqual(
        receipt.checks.filter((check) => !check.ok).map((check) => check.name),
        ['dormant https://tuturuuu.com/research']
      );
    });

  it('accepts Web answers that stay off Research', () => {
    assert.deepEqual(checkDormant({ status: 404, headers: {} }), []);
    assert.deepEqual(
      checkDormant({
        status: 308,
        location: 'https://tuturuuu.com/en/research',
      }),
      []
    );
    assert.deepEqual(
      checkDormant({ status: 200, text: JSON.stringify({ appName: 'web' }) }),
      []
    );
  });
});
