import { isModelAllowed, policyAllowsModelHost } from '@tuturuuu/research-core';
import { describe, expect, test } from 'vitest';
import {
  bindModelHosts,
  boundHeaders,
  nodeBaseUrl,
  type HostConfig,
} from '../src';

const node = {
  id: 'gpu-01',
  name: 'Lab GPU 01',
  tunnelHostname: 'gpu-01.research.example.com',
  server: 'vllm' as const,
  accessClientIdEnv: 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_ID',
  accessClientSecretEnv: 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET',
};
const client = {
  id: 'client-box',
  name: 'Client inference box',
  baseUrl: 'https://inference.client.example/v1',
  headersFromEnv: { Authorization: 'RESEARCH_CLIENT_TOKEN' },
};
const onNode: HostConfig = {
  boundary: 'our-machines',
  nodes: [node],
  models: [
    {
      modelId: 'Qwen/Qwen3-VL-30B-A3B-Instruct',
      purpose: 'extract',
      kind: 'our-gpu-node',
      host: 'gpu-01',
    },
    {
      modelId: 'BAAI/bge-m3',
      purpose: 'embed',
      kind: 'our-gpu-node',
      host: 'gpu-01',
    },
  ],
};

describe('M-A model host binding', () => {
  test('binds node models to the registered node, named by its Tunnel hostname, behind Access headers', () => {
    const { hosts, allowlist } = bindModelHosts(onNode);
    expect(hosts).toHaveLength(1);
    expect(hosts[0]).toMatchObject({
      baseUrl: 'https://gpu-01.research.example.com/v1',
      host: {
        id: 'gpu-01',
        kind: 'our-gpu-node',
        displayName:
          'Lab GPU 01, our GPU node at gpu-01.research.example.com (Cloudflare Tunnel)',
      },
      headersFromEnv: {
        'cf-access-client-id': 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_ID',
        'cf-access-client-secret': 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET',
      },
    });
    const policy = {
      projectId: 'p',
      dataBoundary: 'our-machines' as const,
      allowedModels: allowlist,
      embedAllowedApps: [],
    };
    expect(policyAllowsModelHost(policy, 'BAAI/bge-m3', 'gpu-01')).toBe(true);
    expect(
      isModelAllowed(
        policy,
        {
          id: 'BAAI/bge-m3',
          host: hosts[0]!.host,
          purpose: 'embed',
          openness: 'open',
          boundaries: ['our-machines'],
        },
        'our-machines',
        'embed'
      )
    ).toBe(true);
  });

  test('refuses a node model whose node is not registered', () => {
    expect(() => bindModelHosts({ ...onNode, nodes: [] })).toThrow(
      'not registered'
    );
    expect(() =>
      bindModelHosts({
        ...onNode,
        models: [{ ...onNode.models![0]!, host: 'gpu-02' }],
      })
    ).toThrow('not registered');
  });

  test('refuses a client model whose endpoint is not declared, and names the real client host', () => {
    const config: HostConfig = {
      boundary: 'client-machines',
      clientEndpoints: [client],
      models: [
        {
          modelId: 'llama3.1:8b',
          purpose: 'extract',
          kind: 'client-machines',
          host: 'client-box',
        },
      ],
    };
    const [bound] = bindModelHosts(config).hosts;
    expect(bound?.host.displayName).toBe(
      'Client inference box, client machine at inference.client.example'
    );
    expect(bound?.headersFromEnv).toEqual({
      authorization: 'RESEARCH_CLIENT_TOKEN',
    });
    expect(() => bindModelHosts({ ...config, clientEndpoints: [] })).toThrow(
      'not declared'
    );
    expect(() =>
      bindModelHosts({
        ...config,
        models: [{ ...config.models![0]!, host: 'other-box' }],
      })
    ).toThrow('not declared');
  });

  test('binds a gateway model only to a known provider-qualified id on its provider host', () => {
    const gateway = (modelId: string, host = 'deepinfra'): HostConfig => ({
      boundary: 'cloudflare-test',
      models: [
        {
          modelId,
          purpose: 'extract',
          kind: 'gateway-routed-third-party',
          host,
        },
      ],
    });
    expect(
      bindModelHosts(gateway('deepinfra/Qwen/Qwen3-VL-30B-A3B-Instruct'))
        .hosts[0]?.host
    ).toEqual({
      id: 'deepinfra',
      kind: 'gateway-routed-third-party',
      displayName:
        'Open models hosted by DeepInfra (through Cloudflare AI Gateway)',
    });
    expect(() => bindModelHosts(gateway('Qwen/Qwen3'))).toThrow(
      'provider-qualified'
    );
    expect(() =>
      bindModelHosts(gateway('unknownprovider/model', 'unknownprovider'))
    ).toThrow('provider-qualified');
    expect(() => bindModelHosts(gateway('deepinfra/model', 'other'))).toThrow(
      'provider-qualified'
    );
    expect(() => bindModelHosts(gateway('deepinfra/'))).toThrow();
    // Built from parts, as the Workers AI exit guard builds its own patterns,
    // so the guard keeps flagging only real Workers AI use.
    const workersAiId = `${'workers'}-ai/${'@'}cf/meta/llama`;
    expect(() => bindModelHosts(gateway(workersAiId))).toThrow('@cf');
  });

  test('checks the gateway provider on every entry of a host, not only the first', () => {
    const entry = (modelId: string) => ({
      modelId,
      purpose: 'extract' as const,
      kind: 'gateway-routed-third-party' as const,
      host: 'deepinfra',
    });
    const first = entry('deepinfra/model-a');
    const twoGood = bindModelHosts({
      boundary: 'cloudflare-test',
      models: [first, entry('deepinfra/model-b')],
    });
    expect(twoGood.allowlist.map(({ modelId }) => modelId)).toEqual([
      'deepinfra/model-a',
      'deepinfra/model-b',
    ]);
    for (const later of [
      [entry('openai/gpt-x')],
      [entry('bare-model')],
      [entry('deepinfra/model-b'), entry('openai/gpt-x')],
      [entry('deepinfra/model-b'), entry('bare-model')],
      [entry('deepinfra/')],
    ])
      expect(
        () =>
          bindModelHosts({
            boundary: 'cloudflare-test',
            models: [first, ...later],
          }),
        later.map(({ modelId }) => modelId).join(',')
      ).toThrow('provider-qualified');
  });

  test('refuses a host kind the boundary does not allow, and any unknown or "open" kind', () => {
    expect(() =>
      bindModelHosts({ ...onNode, boundary: 'client-machines' })
    ).toThrow('allows only client-machines');
    expect(() =>
      bindModelHosts({
        ...onNode,
        models: [{ ...onNode.models![0]!, kind: 'open' as never }],
      })
    ).toThrow();
    expect(() =>
      bindModelHosts({ ...onNode, boundary: 'anywhere' as never })
    ).toThrow('boundary');
    expect(() =>
      bindModelHosts({ boundary: 'anywhere' as never, models: [] })
    ).toThrow('Invalid model hosts: boundary');
  });

  test('has no default: no models allows nothing, and wildcards or empty ids are refused', () => {
    expect(bindModelHosts({ boundary: 'our-machines', nodes: [node] })).toEqual(
      { hosts: [], allowlist: [] }
    );
    for (const modelId of ['*', '', ' ', 'any model'])
      expect(() =>
        bindModelHosts({
          ...onNode,
          models: [{ ...onNode.models![0]!, modelId }],
        })
      ).toThrow('concrete modelId');
    expect(() =>
      bindModelHosts({
        ...onNode,
        models: [{ ...onNode.models![0]!, host: undefined as never }],
      })
    ).toThrow();
  });

  test('a node Tunnel hostname is a public DNS name, reached over https only', () => {
    for (const tunnelHostname of [
      '127.0.0.1',
      'localhost',
      'gpu.local',
      'gpu.internal',
      'gpu-01.example.com:8443',
      'gpu-01.example.com/v1',
      'GPU.example.com',
      'http://gpu.example.com',
    ])
      expect(() =>
        bindModelHosts({ ...onNode, nodes: [{ ...node, tunnelHostname }] })
      ).toThrow();
    expect(nodeBaseUrl(node)).toBe('https://gpu-01.research.example.com/v1');
  });

  test('client endpoints follow the loopback-only http rule and set only credential headers', () => {
    const config = (patch: Partial<typeof client>): HostConfig => ({
      boundary: 'client-machines',
      clientEndpoints: [{ ...client, ...patch }],
      models: [],
    });
    expect(() =>
      bindModelHosts(config({ baseUrl: 'http://127.0.0.1:11434/v1' }))
    ).not.toThrow();
    for (const baseUrl of [
      'http://10.0.0.5/v1',
      'http://inference.client.example/v1',
      'https://user:pw@inference.client.example/v1',
      'https://inference.client.example/v1?key=x',
      'https://inference.client.example/v1#',
    ])
      expect(() => bindModelHosts(config({ baseUrl }))).toThrow('loopback');
    expect(() =>
      bindModelHosts(config({ headersFromEnv: { cookie: 'RESEARCH_X' } }))
    ).toThrow('may set only');
    expect(() =>
      bindModelHosts(
        config({ headersFromEnv: { authorization: 'GITHUB_TOKEN' } })
      )
    ).toThrow('RESEARCH_*');
    expect(() =>
      bindModelHosts(
        config({ headersFromEnv: { authorization: 'sk-live-value' } })
      )
    ).toThrow('never hold a value');
  });

  test('node Access credentials are RESEARCH_* variable names', () => {
    for (const patch of [
      { accessClientIdEnv: 'CF_ACCESS_CLIENT_ID' },
      { accessClientSecretEnv: 'secret-value-not-a-name' },
    ])
      expect(() =>
        bindModelHosts({ ...onNode, nodes: [{ ...node, ...patch }] })
      ).toThrow('RESEARCH_*');
  });

  test('display names stay plain text so they cannot inject into CLI output or packets', () => {
    for (const name of [
      "Lab'; rm -rf /",
      'GPU $(id)',
      'a<script>',
      '',
      'x'.repeat(61),
    ])
      expect(() =>
        bindModelHosts({ ...onNode, nodes: [{ ...node, name }] })
      ).toThrow();
  });

  test('credentials resolve from the named variables at call time only', () => {
    const [bound] = bindModelHosts(onNode).hosts;
    expect(boundHeaders(bound!, {})).toEqual({});
    expect(
      boundHeaders(bound!, {
        RESEARCH_NODE_GPU_01_ACCESS_CLIENT_ID: 'id-value',
        RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET: 'secret-value',
      })
    ).toEqual({
      'cf-access-client-id': 'id-value',
      'cf-access-client-secret': 'secret-value',
    });
    expect(JSON.stringify(bindModelHosts(onNode))).not.toContain(
      'secret-value'
    );
  });

  test('F4: gateway model ids reject empty, dot, and dot-dot path segments', () => {
    for (const modelId of [
      'deepinfra//',
      'deepinfra/.',
      'deepinfra/..',
      'deepinfra/../openai/gpt-4o',
      'deepinfra/x/../../openai/gpt-4o',
      'deepinfra/x/',
      'deepinfra/x//y',
    ]) {
      expect(
        () =>
          bindModelHosts({
            boundary: 'cloudflare-test',
            models: [
              {
                modelId,
                purpose: 'extract',
                kind: 'gateway-routed-third-party',
                host: 'deepinfra',
              },
            ],
          }),
        modelId
      ).toThrow(/Invalid model hosts/);
    }
    expect(() =>
      bindModelHosts({
        boundary: 'cloudflare-test',
        models: [
          {
            modelId: 'deepinfra/meta-llama/Llama-3.3-70B-Instruct',
            purpose: 'extract',
            kind: 'gateway-routed-third-party',
            host: 'deepinfra',
          },
        ],
      })
    ).not.toThrow();
  });

  test('F5: non-string modelId is refused with the binding error on every kind', () => {
    for (const badId of [['deepinfra/x'], 42, null, undefined, { a: 1 }]) {
      expect(() =>
        bindModelHosts({
          boundary: 'cloudflare-test',
          models: [
            {
              modelId: badId as unknown as string,
              purpose: 'extract',
              kind: 'gateway-routed-third-party',
              host: 'deepinfra',
            },
          ],
        })
      ).toThrow(/Invalid model hosts/);
    }
    for (const badId of [['qwen'], 42, null, undefined, { a: 1 }]) {
      expect(() =>
        bindModelHosts({
          ...onNode,
          models: [
            {
              modelId: badId as unknown as string,
              purpose: 'extract',
              kind: 'our-gpu-node',
              host: 'gpu-01',
            },
          ],
        })
      ).toThrow(/Invalid model hosts/);
    }
  });
});
