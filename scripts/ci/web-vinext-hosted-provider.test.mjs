import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertSettingsProjection,
  assertUploadedNext,
} from './web-vinext-hosted-candidate.mjs';
import { cloudflareProvider } from './web-vinext-hosted-provider.mjs';

const FAMILY = 'dashboard';
const PRIOR = 'c'.repeat(40);
const NEXT = 'd'.repeat(40);
const ORPHAN = 'e'.repeat(40);
const STAMP = 'PLATFORM_DEPLOYMENT_STAMP';
const header = (sha) => `/*\n  x-tuturuuu-build: ${sha}\n`;

function version(id, number, sha, annotations) {
  return {
    id,
    number,
    annotations,
    resources: {
      bindings: [
        { name: STAMP, type: 'plain_text', text: sha.slice(0, 12) },
        { name: 'SITE', type: 'plain_text', text: 'https://tuturuuu.com' },
        { name: 'TOKEN', type: 'secret_text' },
        { name: 'ASSETS', type: 'assets' },
      ],
      script_runtime: {
        compatibility_date: '2026-11-01',
        compatibility_flags: ['global_fetch_strictly_public', 'nodejs_compat'],
        usage_model: 'standard',
        assets: {
          raw_headers: header(sha),
          headers: { rules: { '/*': { set: { 'x-tuturuuu-build': sha } } } },
        },
      },
      script: {
        etag: `etag-${sha.slice(0, 4)}`,
        handlers: ['fetch'],
        last_deployed_from: 'api',
      },
    },
  };
}

const current = version('00000000-0000-4000-8000-000000000001', 76, PRIOR, {
  'workers/message': `vinext ${FAMILY} ${PRIOR}`,
  'workers/tag': 'a'.repeat(64),
  'workers/triggered_by': 'version_upload',
});
const deployment = {
  id: '00000000-0000-4000-8000-0000000000d1',
  versions: [{ version_id: current.id, percentage: 100 }],
};
const leftoverAnnotations = {
  'workers/message': `vinext ${FAMILY} ${ORPHAN}`,
  'workers/tag': 'b'.repeat(64),
  'workers/triggered_by': 'version_upload',
};
const leftover = (edit = () => {}) => {
  const next = version(
    '00000000-0000-4000-8000-000000000002',
    77,
    ORPHAN,
    structuredClone(leftoverAnnotations)
  );
  edit(next);
  return next;
};
const scriptSettings = {
  logpush: false,
  observability: { enabled: true },
  tags: null,
  tail_consumers: null,
};
const settingsFor = (projected, edit = () => {}) => {
  const settings = {
    annotations: projected.annotations,
    bindings: structuredClone(projected.resources.bindings),
    compatibility_date: '2026-11-01',
    compatibility_flags: ['global_fetch_strictly_public', 'nodejs_compat'],
    logpush: false,
    observability: { enabled: true },
    placement: {},
    tags: [],
    tail_consumers: [],
    usage_model: 'standard',
  };
  edit(settings);
  return settings;
};
const project = (projected, settings = settingsFor(projected)) =>
  assertSettingsProjection({
    family: FAMILY,
    deployment,
    current,
    currentSha: PRIOR,
    projected,
    settings,
    scriptSettings,
  });
const NOT_CANDIDATE = /Latest upload is not an inactive Vinext candidate/u;

test('settings may project the serving version', () => {
  project(current);
});

test('a real failed-run leftover built on the serving version is accepted', () => {
  project(leftover());
});

test('a leftover with foreign, missing or non-string annotations fails closed', () => {
  const { 'workers/tag': _tag, ...noTag } = leftoverAnnotations;
  const { 'workers/triggered_by': _trigger, ...noTrigger } =
    leftoverAnnotations;
  const rejected = [
    null,
    {},
    noTag,
    noTrigger,
    { ...leftoverAnnotations, 'workers/tag': ['b'.repeat(64)] },
    {
      ...leftoverAnnotations,
      'workers/message': [`vinext ${FAMILY} ${ORPHAN}`],
    },
    { ...leftoverAnnotations, 'workers/triggered_by': ['version_upload'] },
    { ...leftoverAnnotations, 'workers/message': `vinext api-ops ${ORPHAN}` },
    {
      ...leftoverAnnotations,
      'workers/message': `vinext ${FAMILY} ${ORPHAN.slice(0, 12)}`,
    },
    {
      ...leftoverAnnotations,
      'workers/message': `vinext ${FAMILY} ${ORPHAN}\n`,
    },
    { ...leftoverAnnotations, 'workers/tag': 'B'.repeat(64) },
    { ...leftoverAnnotations, 'workers/tag': 'b'.repeat(63) },
    { ...leftoverAnnotations, 'workers/triggered_by': 'deployment' },
    { ...leftoverAnnotations, 'workers/extra': 'x' },
  ];
  for (const annotations of rejected) {
    const projected = leftover((next) => {
      next.annotations = annotations;
    });
    assert.throws(
      () => project(projected, settingsFor(projected)),
      NOT_CANDIDATE
    );
  }
});

test('a forged or other-base leftover fails closed', () => {
  const cases = [
    [
      (next) =>
        next.resources.bindings.push({ name: 'X', type: 'secret_text' }),
      /Version binding parity failed/u,
    ],
    [
      (next) => {
        next.resources.bindings[1].text = 'https://evil.example';
      },
      /Version binding parity failed/u,
    ],
    [
      (next) => {
        next.resources.bindings[0].text = 'ffffffffffff';
      },
      /Version binding parity failed/u,
    ],
    [
      (next) => {
        next.resources.script_runtime.compatibility_date = '2026-12-01';
      },
      /Version runtime parity failed/u,
    ],
    [
      (next) => {
        next.resources.script_runtime.assets.raw_headers = header(NEXT);
      },
      /Version runtime parity failed/u,
    ],
    [
      (next) => {
        next.resources.script.handlers = ['fetch', 'scheduled'];
      },
      /Version script parity failed/u,
    ],
    [
      (next) => {
        next.number = 76;
      },
      NOT_CANDIDATE,
    ],
    [
      (next) => {
        next.number = '77';
      },
      NOT_CANDIDATE,
    ],
    [
      (next) => {
        next.annotations['workers/message'] = `vinext ${FAMILY} ${PRIOR}`;
      },
      NOT_CANDIDATE,
    ],
  ];
  for (const [edit, error] of cases) {
    const projected = leftover(edit);
    assert.throws(() => project(projected, settingsFor(projected)), error);
  }
  const serving = leftover();
  assert.throws(
    () =>
      assertSettingsProjection({
        family: FAMILY,
        deployment: {
          ...deployment,
          versions: [
            ...deployment.versions,
            { version_id: serving.id, percentage: 0 },
          ],
        },
        current,
        currentSha: PRIOR,
        projected: serving,
        settings: settingsFor(serving),
        scriptSettings,
      }),
    NOT_CANDIDATE
  );
});

test('leftover settings drift from the serving version fails closed', () => {
  const projected = leftover();
  const drift = [
    (settings) => {
      settings.tail_consumers = [{ service: 'exfil' }];
    },
    (settings) => {
      settings.limits = { cpu_ms: 300000 };
    },
    (settings) => {
      settings.logpush = true;
    },
    (settings) => {
      settings.observability = { enabled: false };
    },
    (settings) => {
      settings.tags = ['foreign'];
    },
    (settings) => {
      settings.usage_model = 'unbound';
    },
    (settings) => {
      settings.bindings.push({ name: 'EXTRA', type: 'secret_text' });
    },
    (settings) => {
      delete settings.placement;
    },
  ];
  for (const edit of drift) {
    assert.throws(
      () => project(projected, settingsFor(projected, edit)),
      /Unexpected public settings|drift from the serving version/u
    );
  }
  assert.throws(
    () =>
      project(
        projected,
        settingsFor(projected, (settings) => {
          settings.annotations = current.annotations;
        })
      ),
    /Latest version and settings differ/u
  );
});

test('an upload slipped in before the candidate fails closed', () => {
  const candidate = '00000000-0000-4000-8000-000000000003';
  assertUploadedNext(
    { items: [{ id: candidate }, { id: current.id }] },
    candidate,
    current.id
  );
  for (const items of [
    [{ id: candidate }, { id: '00000000-0000-4000-8000-000000000009' }],
    [{ id: candidate }],
    [{ id: current.id }, { id: candidate }],
  ]) {
    assert.throws(
      () => assertUploadedNext({ items }, candidate, current.id),
      /Another version was uploaded/u
    );
  }
});

function smokeProvider(identities) {
  const seen = [];
  const provider = cloudflareProvider({
    token: 'test-token',
    smokeDelayMs: 1,
    fetcher: async (url, init) => {
      seen.push({ url: String(url), headers: init.headers });
      const identity =
        identities[Math.min(seen.length - 1, identities.length - 1)];
      return new Response(JSON.stringify({ commitHash: identity }), {
        status: 200,
        headers: {
          'x-gateway-family': 'api-core',
          'x-tuturuuu-build': identity,
        },
      });
    },
  });
  return { provider, seen };
}

const smokeTarget = { family: 'api-core', seal: { sha: NEXT } };
const OVERRIDE = '00000000-0000-4000-8000-000000000002';

test('staged smoke retries edge propagation up to four attempts', async () => {
  const { provider, seen } = smokeProvider([PRIOR, PRIOR, PRIOR, NEXT]);
  await provider.smoke(smokeTarget, PRIOR, { id: OVERRIDE });
  assert.equal(seen.length, 4);
  assert.equal(
    seen[0].headers['Cloudflare-Workers-Version-Overrides'],
    `tuturuuu-web-vinext-api-core="${OVERRIDE}"`
  );
});

test('smoke still fails closed after four prior-identity attempts', async () => {
  const { provider, seen } = smokeProvider([PRIOR]);
  await assert.rejects(
    provider.smoke(smokeTarget, PRIOR),
    /failed to reach the sealed SHA/u
  );
  assert.equal(seen.length, 4);
});

test('smoke rejects an unexpected identity without retrying', async () => {
  const { provider, seen } = smokeProvider([ORPHAN]);
  await assert.rejects(
    provider.smoke(smokeTarget, PRIOR),
    /unexpected build identity/u
  );
  assert.equal(seen.length, 1);
});
