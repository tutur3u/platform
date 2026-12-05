import { describe, expect, test, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { nodeAddPacket, nodeRecord } from '../src';

const input = {
  id: 'gpu-01',
  name: 'Lab GPU 01',
  tunnelHostname: 'gpu-01.research.example.com',
  server: 'vllm' as const,
};

describe('node add provider packet', () => {
  test('records the node with RESEARCH_* credential names and no values, and calls nothing', async () => {
    const network = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', network);
    const { node, files } = await nodeAddPacket(input);
    vi.unstubAllGlobals();
    expect(network).not.toHaveBeenCalled();
    expect(node).toEqual({
      ...input,
      accessClientIdEnv: 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_ID',
      accessClientSecretEnv: 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET',
    });
    expect(JSON.parse(files['payloads/node.json']!)).toEqual(node);
  });

  test('the packet is one-use and has preimage readback, exact payloads, readback and restore', async () => {
    const { files } = await nodeAddPacket(input);
    const packet = files['PACKET.md']!;
    for (const heading of [
      '## 1. Preimage readback',
      '## 2. Exact payloads and writes',
      '## 3. Readback',
      '## 4. Restore',
    ])
      expect(packet).toContain(heading);
    expect(packet).toMatch(/One-use/);
    expect(packet).toMatch(/Security\s+Desk ACK/);
    expect(packet).toContain('STOP is terminal');
    expect(
      JSON.parse(files['payloads/access-application.json']!)
    ).toMatchObject({
      type: 'self_hosted',
      domain: input.tunnelHostname,
      app_launcher_visible: false,
    });
    expect(files['payloads/access-policy.jq']).toContain(
      'decision: "non_identity"'
    );
    expect(files['payloads/dns-record.jq']).toContain('proxied: true');
  });

  test('secrets move only through custody files and stdin, never argv or the packet', async () => {
    const { files } = await nodeAddPacket(input);
    const text = Object.values(files).join('\n');
    expect(text).not.toMatch(/Bearer [A-Za-z0-9]/);
    expect(text).not.toMatch(/-H ["']?Authorization/i);
    expect(text).toContain('-H @"$CF_API_AUTH_HEADER_FILE"');
    expect(text).not.toMatch(/cloudflared (tunnel )?login|--token /);
    expect(text).toContain('--data @-');
  });

  test('SHA256SUMS covers every payload and the packet exactly', async () => {
    const { files } = await nodeAddPacket(input);
    const lines = files.SHA256SUMS!.trim().split('\n');
    const names = Object.keys(files)
      .filter((name) => name !== 'SHA256SUMS')
      .sort();
    expect(lines.map((line) => line.split('  ')[1]).sort()).toEqual(names);
    for (const line of lines) {
      const [hash, name] = line.split('  ');
      expect(createHash('sha256').update(files[name!]!).digest('hex')).toBe(
        hash
      );
    }
  });

  test('refuses unregistrable nodes before writing anything', () => {
    for (const patch of [
      { id: 'GPU_01' },
      { id: 'x' },
      { tunnelHostname: '10.0.0.5' },
      { tunnelHostname: 'gpu.local' },
      { name: "x'; curl evil" },
      { server: 'tgi' },
    ])
      expect(() => nodeRecord({ ...input, ...patch } as never)).toThrow();
  });
});
