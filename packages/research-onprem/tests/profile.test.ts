import { describe, expect, test } from 'vitest';
import {
  parseProfileConfig,
  renderManifests,
  renderTemplate,
  upPlan,
} from '../src';
import { readTemplates } from '../src/node';
import {
  demoConfig,
  gpuNodeConfig,
  node,
  onpremConfig,
  sampleAccessAud,
} from './helpers/config';

describe('profile config', () => {
  test('an onprem profile binds its models and lists credential names only', () => {
    const valid = parseProfileConfig(onpremConfig());
    expect(valid.credentials).toEqual([
      'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_ID',
      'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET',
      'RESEARCH_PG_URL',
      'RESEARCH_S3_ACCESS_KEY_ID',
      'RESEARCH_S3_SECRET_ACCESS_KEY',
    ]);
    const plan = upPlan(valid);
    expect(plan.starts).toMatch(/^nothing/);
    expect(plan.modelHosts).toEqual([
      {
        host: 'Lab GPU 01, our GPU node at gpu-01.research.example.com (Cloudflare Tunnel)',
        kind: 'our-gpu-node',
        models: ['Qwen/Qwen3-VL-30B-A3B-Instruct', 'BAAI/bge-m3'],
      },
    ]);
    expect(plan.adapters.queue).toContain('SKIP LOCKED');
    expect(plan.manifests).toEqual(['compose.yaml', 'research.env.example']);
  });

  test('profiles run only on the on-prem boundaries', () => {
    expect(() =>
      parseProfileConfig(onpremConfig({ boundary: 'cloudflare-test' }))
    ).toThrow('boundary');
    expect(() =>
      parseProfileConfig(
        onpremConfig({
          boundary: 'cloudflare-test',
          nodes: [],
          models: [
            {
              modelId: 'deepinfra/meta-llama/Llama-3.3-70B-Instruct',
              purpose: 'extract',
              kind: 'gateway-routed-third-party',
              host: 'deepinfra',
            },
          ],
        })
      )
    ).toThrow('boundary must be our-machines or client-machines');
    expect(() =>
      parseProfileConfig({ ...onpremConfig(), profile: 'cloud' })
    ).toThrow('profile');
    expect(() => parseProfileConfig({ ...onpremConfig(), version: 2 })).toThrow(
      'version'
    );
    expect(() => parseProfileConfig([])).toThrow('object');
  });

  test('an onprem profile needs Postgres, S3 and valid vectors, and a demo takes none', () => {
    expect(() =>
      parseProfileConfig(onpremConfig({ postgres: undefined }))
    ).toThrow('postgres');
    expect(() =>
      parseProfileConfig(onpremConfig({ blobs: undefined }))
    ).toThrow('blobs');
    expect(() =>
      parseProfileConfig(onpremConfig({ postgres: { urlEnv: 'DATABASE_URL' } }))
    ).toThrow('RESEARCH_*');
    expect(() =>
      parseProfileConfig(
        onpremConfig({
          vectors: {
            kind: 'qdrant',
            url: 'http://qdrant.lan:6333',
            collection: 'r',
          },
        })
      )
    ).toThrow('loopback');
    expect(() =>
      parseProfileConfig(onpremConfig({ vectors: { kind: 'faiss' } as never }))
    ).toThrow('vectors.kind');
    expect(() =>
      parseProfileConfig(onpremConfig({ services: { qdrant: true } }))
    ).toThrow('qdrant');
    expect(() =>
      parseProfileConfig(
        demoConfig({ postgres: { urlEnv: 'RESEARCH_PG_URL' } })
      )
    ).toThrow('demo takes no');
    expect(() =>
      parseProfileConfig(onpremConfig({ paths: { data: '../outside' } }))
    ).toThrow('paths.data');
  });

  test('a demo profile allows a loopback model server on this machine only', () => {
    expect(upPlan(parseProfileConfig(demoConfig())).modelHosts[0]?.host).toBe(
      'This laptop, client machine at 127.0.0.1:11434'
    );
    expect(() =>
      parseProfileConfig(
        demoConfig({
          clientEndpoints: [
            {
              id: 'laptop',
              name: 'LAN box',
              baseUrl: 'http://192.168.1.20:11434/v1',
            },
          ],
        })
      )
    ).toThrow('loopback');
  });

  test('a gpu-node profile serves allowlisted models of its own registered node on loopback', () => {
    expect(upPlan(parseProfileConfig(gpuNodeConfig())).adapters.models).toBe(
      'vllm on http://127.0.0.1:8000, published only through Cloudflare Tunnel gpu-01.research.example.com'
    );
    expect(() => parseProfileConfig(gpuNodeConfig({ nodes: [] }))).toThrow();
    expect(() =>
      parseProfileConfig(
        gpuNodeConfig({
          node: { ...node, tunnelHostname: 'other.example.com' },
        })
      )
    ).toThrow('registered nodes');
    for (const listen of [
      'http://0.0.0.0:8000',
      'http://10.0.0.5:8000',
      'https://127.0.0.1:8000',
      'http://127.0.0.1:80',
    ])
      expect(() =>
        parseProfileConfig(
          gpuNodeConfig({ serve: { ...gpuNodeConfig().serve!, listen } })
        )
      ).toThrow('loopback');
    expect(() =>
      parseProfileConfig(
        gpuNodeConfig({
          serve: { ...gpuNodeConfig().serve!, models: ['BAAI/bge-m3'] },
        })
      )
    ).toThrow('not an allowlisted');
    expect(() =>
      parseProfileConfig(
        gpuNodeConfig({
          serve: {
            ...gpuNodeConfig().serve!,
            tunnelCredentialsFile: 'creds.json',
          },
        })
      )
    ).toThrow('absolute');
    expect(() =>
      parseProfileConfig(gpuNodeConfig({ boundary: 'client-machines' }))
    ).toThrow();
    expect(() =>
      parseProfileConfig(
        gpuNodeConfig({
          serve: {
            ...gpuNodeConfig().serve!,
            access: undefined as never,
          },
        })
      )
    ).toThrow('serve.access');
    expect(() =>
      parseProfileConfig(
        gpuNodeConfig({
          serve: {
            ...gpuNodeConfig().serve!,
            access: { teamName: 'Bad Team!', audTag: sampleAccessAud },
          },
        })
      )
    ).toThrow('teamName');
    expect(() =>
      parseProfileConfig(
        gpuNodeConfig({
          serve: {
            ...gpuNodeConfig().serve!,
            access: { teamName: 'tuturuuu-research', audTag: 'not-a-hex-aud' },
          },
        })
      )
    ).toThrow('audTag');
  });
});

describe('service manifests', () => {
  test('the onprem compose file binds services to loopback and names credentials only', async () => {
    const files = renderManifests(
      parseProfileConfig(onpremConfig()),
      await readTemplates()
    );
    const compose = files['compose.yaml']!;
    expect(compose).toContain('image: pgvector/pgvector:pg17');
    expect(compose).toContain('"127.0.0.1:5432:5432"');
    expect(compose).not.toContain('qdrant:');
    expect(compose).toContain('${RESEARCH_PG_PASSWORD:?');
    expect(compose).not.toMatch(/\{\{|\}\}/);
    for (const line of compose.split('\n').filter((l) => /^\s+- "/.test(l)))
      expect(line).toMatch(/"127\.0\.0\.1:/);
    expect(files['research.env.example']).toContain('RESEARCH_PG_PASSWORD=\n');
    expect(files['research.env.example']).not.toMatch(/=[^\n]/);
    const withQdrant = renderManifests(
      parseProfileConfig(
        onpremConfig({
          vectors: {
            kind: 'qdrant',
            url: 'http://127.0.0.1:6333',
            collection: 'research',
            apiKeyEnv: 'RESEARCH_QDRANT_API_KEY',
          },
          services: { postgres: false, qdrant: true },
        })
      ),
      await readTemplates()
    );
    expect(withQdrant['compose.yaml']).toContain(
      'QDRANT__SERVICE__API_KEY: ${RESEARCH_QDRANT_API_KEY:?set RESEARCH_QDRANT_API_KEY in research.env}'
    );
    expect(withQdrant['compose.yaml']).not.toContain('postgres:');
  });

  test('gpu-node units listen on loopback and publish only through the tunnel hostname', async () => {
    const files = renderManifests(
      parseProfileConfig(gpuNodeConfig()),
      await readTemplates()
    );
    expect(files['research-model-server.service']).toContain(
      'ExecStart=/usr/bin/env vllm serve Qwen/Qwen3-VL-30B-A3B-Instruct --host 127.0.0.1 --port 8000'
    );
    expect(files['cloudflared-config.yml']).toContain(
      `  - hostname: gpu-01.research.example.com\n    service: http://127.0.0.1:8000\n    originRequest:\n      access:\n        required: true\n        teamName: tuturuuu-research\n        audTag:\n          - ${sampleAccessAud}\n  - service: http_status:404\n`
    );
    const templates = await readTemplates();
    expect(() =>
      renderManifests(parseProfileConfig(gpuNodeConfig()), {
        ...templates,
        'cloudflared-config.yml': templates['cloudflared-config.yml'].replace(
          '        required: true\n',
          ''
        ),
      })
    ).toThrow('originRequest.access');
    expect(files['research-cloudflared.service']).toContain(
      'tunnel --config /etc/cloudflared/research-gpu-01.yml run'
    );
    expect(Object.values(files).join('\n')).not.toMatch(
      /\{\{|\}\}|--token|login/
    );
    const ollama = renderManifests(
      parseProfileConfig(
        gpuNodeConfig({
          nodes: [{ ...node, server: 'ollama' }],
          node: { ...node, server: 'ollama' },
        })
      ),
      await readTemplates()
    );
    expect(ollama['research-model-server.service']).toContain(
      'Environment=OLLAMA_HOST=127.0.0.1:8000'
    );
  });

  test('the renderer refuses unsafe values, unknown placeholders and unknown blocks', () => {
    expect(renderTemplate('a {{x}} b', { x: 'ok-1' })).toBe('a ok-1 b');
    for (const value of [
      'a\nExecStartPre=/bin/sh',
      'x; rm',
      '$(id)',
      'a"b',
      '%h',
    ])
      expect(() => renderTemplate('{{x}}', { x: value })).toThrow('Unsafe');
    expect(() => renderTemplate('{{y}}', { x: 'a' })).toThrow(
      'Unknown template value'
    );
    expect(() => renderTemplate('# {{#z}}\nq\n# {{/z}}\n', {})).toThrow(
      'Unknown template block'
    );
    for (const template of [
      'a {{X}} b',
      'a {{ x }} b',
      '# {{#z}}\nunclosed\n',
      'stray }}',
    ])
      expect(
        () => renderTemplate(template, { x: 'a' }, { z: true }),
        template
      ).toThrow('Unrendered template marker');
    expect(renderTemplate('P=${RESEARCH_PG_PASSWORD:?set it}', {}, {})).toBe(
      'P=${RESEARCH_PG_PASSWORD:?set it}'
    );
  });
});
