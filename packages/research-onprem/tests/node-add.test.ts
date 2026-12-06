import { describe, expect, test, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { nodeAddPacket, nodeRecord } from '../src';

const input = {
  id: 'gpu-01',
  name: 'Lab GPU 01',
  tunnelHostname: 'gpu-01.research.example.com',
  server: 'vllm' as const,
  rotationOwner: 'ops-oncall@tuturuuu.com',
};

describe('node add provider packet', () => {
  test('records the node with RESEARCH_* credential names and no values, and calls nothing', async () => {
    const network = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', network);
    const { node, files } = await nodeAddPacket(input);
    vi.unstubAllGlobals();
    expect(network).not.toHaveBeenCalled();
    expect(node).toEqual({
      id: input.id,
      name: input.name,
      tunnelHostname: input.tunnelHostname,
      server: input.server,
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
      service_auth_401_redirect: true,
    });
    expect(files['payloads/access-policy.jq']).toContain(
      'decision: "non_identity"'
    );
    expect(files['payloads/dns-record.jq']).toContain('proxied: true');
  });

  test('T1: writes create tunnel, service token, Access app, policy, app+policy readback, and DNS LAST, with reverse-order restore', async () => {
    const { files } = await nodeAddPacket(input);
    const packet = files['PACKET.md']!;
    const step2 = packet.slice(
      packet.indexOf('## 2. Exact payloads and writes'),
      packet.indexOf('## 3. Readback')
    );
    const writeMarkers = [
      '/cfd_tunnel" > "$CUSTODY_DIR/tunnel.json"',
      '/access/service_tokens" > "$CUSTODY_DIR/service-token.json"',
      '/access/apps" > "$CUSTODY_DIR/access-app.json"',
      '/access/apps/$APP_ID/policies" > "$CUSTODY_DIR/access-policy.json"',
      '/access/apps/$APP_ID"',
      '/access/apps/$APP_ID/policies"',
      '/dns_records" > "$CUSTODY_DIR/dns.json"',
    ];
    let previous = -1;
    for (const marker of writeMarkers) {
      const idx = step2.indexOf(marker, previous + 1);
      expect(idx, `expected write step ${marker} in order`).toBeGreaterThan(
        previous
      );
      previous = idx;
    }
    const firstDnsWrite = step2.indexOf('/dns_records"');
    const lastPolicyReadback = step2.lastIndexOf(
      '/access/apps/$APP_ID/policies"'
    );
    expect(firstDnsWrite).toBeGreaterThan(lastPolicyReadback);
    expect(step2.lastIndexOf('/dns_records"')).toBe(firstDnsWrite);

    const step4 = packet.slice(packet.indexOf('## 4. Restore'));
    const restoreMarkers = [
      '/dns_records/${DNS_ID:?}"',
      '/access/apps/${APP_ID:?}/policies/${POLICY_ID:?}"',
      '/access/apps/${APP_ID:?}"',
      '/access/service_tokens/${TOKEN_ID:?}"',
      '/cfd_tunnel/${TUNNEL_ID:?}/connections"',
      '/cfd_tunnel/${TUNNEL_ID:?}"',
    ];
    let restorePrev = -1;
    for (const marker of restoreMarkers) {
      const idx = step4.indexOf(marker, restorePrev + 1);
      expect(
        idx,
        `expected restore step ${marker} in reverse order`
      ).toBeGreaterThan(restorePrev);
      restorePrev = idx;
    }
  });

  test('T2 & custody cleanup: unauthenticated /v1/models readback asserts exactly 401 and deletes access-headers with a receipt entry', async () => {
    const { files } = await nodeAddPacket(input);
    const packet = files['PACKET.md']!;
    const step3 = packet.slice(
      packet.indexOf('## 3. Readback'),
      packet.indexOf('## 4. Restore')
    );
    expect(step3).not.toContain('!= 200');
    expect(step3).toContain(
      `UNAUTH_STATUS=$(curl -sS -o /dev/null -w '%{http_code}' https://${input.tunnelHostname}/v1/models)`
    );
    expect(step3).toContain('test "$UNAUTH_STATUS" -eq 401');
    const authProbe = step3.indexOf('-H @"$CUSTODY_DIR/access-headers"');
    const deleteHeaders = step3.indexOf(
      'rm -f "$CUSTODY_DIR/access-headers"',
      authProbe
    );
    const assertGone = step3.indexOf(
      'test ! -e "$CUSTODY_DIR/access-headers"',
      deleteHeaders
    );
    const recordReceipt = step3.indexOf('access-headers: deleted', assertGone);
    expect(authProbe).toBeGreaterThan(-1);
    expect(deleteHeaders).toBeGreaterThan(authProbe);
    expect(assertGone).toBeGreaterThan(deleteHeaders);
    expect(recordReceipt).toBeGreaterThan(assertGone);
  });

  test('T4: service-token duration is capped at 2160h (90d) and records a named rotation owner', async () => {
    const { files } = await nodeAddPacket(input);
    const tokenPayload = JSON.parse(
      files['payloads/access-service-token.json']!
    );
    expect(tokenPayload.duration).toBe('2160h');
    expect(files['PACKET.md']).toContain(
      `| Rotation owner | ${input.rotationOwner} |`
    );

    const shorter = await nodeAddPacket({
      ...input,
      serviceTokenDurationHours: 720,
    });
    expect(
      JSON.parse(shorter.files['payloads/access-service-token.json']!).duration
    ).toBe('720h');

    for (const badHours of [0, -1, 2161, 8760, 1.5, Number.NaN]) {
      await expect(
        nodeAddPacket({ ...input, serviceTokenDurationHours: badHours })
      ).rejects.toThrow(/2160/);
    }
    for (const badOwner of ['', '   ', 'TBD', 'todo', 'none', 'a; rm -rf /']) {
      await expect(
        nodeAddPacket({ ...input, rotationOwner: badOwner })
      ).rejects.toThrow(/rotation-owner/);
    }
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
