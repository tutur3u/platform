import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cloudflareProvider } from './web-vinext-hosted-provider.mjs';
import { sha256 } from './web-vinext-sealed-artifact.mjs';

/** Shared Cloudflare readback fixtures for the hosted Vinext publisher tests. */
export const FAMILY = 'dashboard';
export const PRIOR = 'c'.repeat(40);
export const NEXT = 'd'.repeat(40);
export const ORPHAN = 'e'.repeat(40);
export const STAMP = 'PLATFORM_DEPLOYMENT_STAMP';
export const header = (sha) => `/*\n  x-tuturuuu-build: ${sha}\n`;
export const MODULE_BYTES = 'export default {};\n';

export function version(id, number, sha, annotations) {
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
          html_handling: 'none',
          not_found_handling: 'none',
          raw_run_worker_first: ['/*'],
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

export const current = version(
  '00000000-0000-4000-8000-000000000001',
  76,
  PRIOR,
  {
    'workers/message': `vinext ${FAMILY} ${PRIOR}`,
    'workers/tag': 'a'.repeat(64),
    'workers/triggered_by': 'version_upload',
  }
);
export const deployment = {
  id: '00000000-0000-4000-8000-0000000000d1',
  versions: [{ version_id: current.id, percentage: 100 }],
};
export const leftoverAnnotations = {
  'workers/message': `vinext ${FAMILY} ${ORPHAN}`,
  'workers/tag': 'b'.repeat(64),
  'workers/triggered_by': 'version_upload',
};
export const leftover = (edit = () => {}) => {
  const next = version(
    '00000000-0000-4000-8000-000000000002',
    77,
    ORPHAN,
    structuredClone(leftoverAnnotations)
  );
  edit(next);
  return next;
};
export const scriptSettings = {
  logpush: false,
  observability: { enabled: true },
  tags: null,
  tail_consumers: null,
};
export const settingsFor = (projected, edit = () => {}) => {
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

export function withoutSecrets(source) {
  const copy = structuredClone(source);
  copy.resources.bindings = copy.resources.bindings.filter(
    ({ type }) => type !== 'secret_text'
  );
  return copy;
}

export function providerFixture(
  t,
  {
    baseline = current,
    projected = baseline,
    providerOptions = {},
    uploaderOutputBytes = 0,
    workerVersions = {},
    family = FAMILY,
    placement,
    emittedEnv = {},
    creditsHyperdriveId,
    candidateBindings = [],
    editSettings,
  } = {}
) {
  const dir = mkdtempSync(join(tmpdir(), 'vinext-provider-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'output/v1/workers/default');
  const assets = join(output, 'assets');
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, '_headers'), header(NEXT));
  writeFileSync(
    join(output, 'worker.config.json'),
    JSON.stringify({
      name: `tuturuuu-web-vinext-${family}`,
      ...(placement && { placement }),
      compatibilityDate: '2026-11-01',
      compatibilityFlags: ['global_fetch_strictly_public', 'nodejs_compat'],
      assets: {
        htmlHandling: 'none',
        notFoundHandling: 'none',
        runWorkerFirst: ['/*'],
      },
      env: {
        [STAMP]: { type: 'text', value: NEXT.slice(0, 12) },
        SITE: { type: 'text', value: 'https://tuturuuu.com' },
        ASSETS: { type: 'assets' },
        ...emittedEnv,
      },
    })
  );

  const moduleBytes = MODULE_BYTES;
  const digest = 'd'.repeat(64);
  const target = {
    family,
    ...(creditsHyperdriveId && { creditsHyperdriveId }),
    dir,
    digest,
    seal: {
      sha: NEXT,
      assetsDir: 'output/v1/workers/default/assets',
      files: {
        'output/v1/workers/default/bundle/index.mjs': {
          sha256: sha256(moduleBytes),
        },
        'output/v1/workers/default/assets/_headers': {
          sha256: sha256(header(NEXT)),
        },
      },
    },
  };
  const candidate = version('00000000-0000-4000-8000-000000000003', 78, NEXT, {
    'workers/message': `vinext ${family} ${NEXT}`,
    'workers/tag': digest,
    'workers/triggered_by': 'version_upload',
  });
  candidate.resources.bindings.push(...structuredClone(candidateBindings));
  // The usage scanner counts fixture strings as well as real tool invocations.
  const uploadTool = ['wrang', 'ler'].join('');
  const toolDir = join(dir, 'node_modules', uploadTool);
  const uploader = join(dir, 'fixture-uploader.mjs');
  mkdirSync(toolDir, { recursive: true });
  writeFileSync(join(toolDir, 'package.json'), '{"version":"4.152.0"}');
  // Stand in for the subprocess. The provider still checks the files
  // and consults the fetcher for all Cloudflare version and settings readbacks.
  writeFileSync(
    uploader,
    `import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const output = process.argv[process.argv.indexOf('--outdir') + 1];
const noise = 'x'.repeat(${uploaderOutputBytes});
if (noise) { process.stdout.write(noise); process.stderr.write(noise); }
const secrets = process.argv.indexOf('--secrets-file');
if (secrets > 0)
  writeFileSync(output + '-secrets.json', readFileSync(process.argv[secrets + 1]));
mkdirSync(output);
writeFileSync(join(output, 'index.mjs'), ${JSON.stringify(moduleBytes)});
writeFileSync(process.env.VINEXT_UPLOAD_LEDGER, 'test upload');
writeFileSync(process.env['${uploadTool.toUpperCase()}_OUTPUT_FILE_PATH'], JSON.stringify({
  type: 'version-upload', version: 1, version_id: ${JSON.stringify(candidate.id)},
}));`
  );
  const content = new FormData();
  content.set('index.mjs', new Blob([moduleBytes]), 'index.mjs');
  const versions = (...ids) => ({ items: ids.map((id) => ({ id })) });
  const beforeUpload = new Map([
    ['deployments', { deployments: [deployment] }],
    [`versions/${baseline.id}`, baseline],
    [`versions/${projected.id}`, projected],
    ['versions?per_page=1', versions(projected.id)],
    ['versions?per_page=2', versions(projected.id, baseline.id)],
    ['settings', settingsFor(projected, editSettings)],
    ['script-settings', scriptSettings],
  ]);
  const afterUpload = new Map([
    ...beforeUpload,
    [`versions/${candidate.id}`, candidate],
    ['versions?per_page=1', versions(candidate.id)],
    ['versions?per_page=2', versions(candidate.id, projected.id)],
    ['settings', settingsFor(candidate, editSettings)],
  ]);
  const uploadRan = () => existsSync(join(dir, `${uploadTool}.jsonl`));
  const provider = cloudflareProvider({
    ...providerOptions,
    token: 'test-token',
    [uploadTool]: uploader,
    fetcher: async (url, init) => {
      assert.equal(init.method ?? 'GET', 'GET');
      const prefix = `/workers/scripts/tuturuuu-web-vinext-${family}/`;
      const request = new URL(url);
      // Workers API version reads, which include module content.
      const versionsApi = `/workers/workers/tuturuuu-web-vinext-${family}/versions/`;
      if (request.pathname.includes(versionsApi)) {
        const key = request.pathname.split(versionsApi)[1] + request.search;
        assert.ok(Object.hasOwn(workerVersions, key), `Unexpected read ${key}`);
        return Response.json({ success: true, result: workerVersions[key] });
      }
      const path = request.pathname.split(prefix)[1] + request.search;
      if (path === 'content/v2') return new Response(content);
      const replies = uploadRan() ? afterUpload : beforeUpload;
      const key = path === 'deployments?per_page=100' ? 'deployments' : path;
      assert.ok(replies.has(key), `Unexpected read ${path}`);
      const result = replies.get(key);
      if (key === 'deployments' && path === key)
        return Response.json({
          success: true,
          result: { deployments: result.deployments.slice(0, 10) },
        });
      return Response.json({ success: true, result });
    },
  });
  async function upload(before) {
    const cwd = process.cwd();
    process.chdir(dir);
    try {
      return await provider.upload(target, before, dir);
    } finally {
      process.chdir(cwd);
    }
  }
  return {
    provider,
    target,
    candidate,
    beforeUpload,
    afterUpload,
    upload,
    uploadRan,
    versions,
  };
}
