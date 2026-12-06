import { spawnSync } from 'node:child_process';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { nodeAddPacket, shellPreamble } from '../src';

/**
 * Runs the packet's own shell blocks against a stub `curl` that answers from
 * fixtures and logs every request. Nothing reaches a network or provider.
 * Needs bash, jq, openssl and shasum, which the packet itself requires.
 */
const tools = ['bash', 'jq', 'openssl', 'shasum'];
const haveTools = tools.every(
  (tool) => spawnSync('sh', ['-c', `command -v ${tool}`]).status === 0
);

const input = {
  id: 'gpu-01',
  name: 'Lab GPU 01',
  tunnelHostname: 'gpu-01.research.example.com',
  server: 'vllm' as const,
  rotationOwner: 'ops-oncall@tuturuuu.com',
};
const aud = 'b'.repeat(64);
const clientId = 'fixture-client-id-5d1e.access';
const clientSecret = 'fixture-client-secret-91c4e7';

const stubCurl = String.raw`#!/usr/bin/env bash
set -u
method=GET; url=; write=; data=; auth=
args=("$@")
for ((i = 0; i < ${'$'}{#args[@]}; i++)); do
  case "${'$'}{args[i]}" in
    -X) method="${'$'}{args[i+1]}" ;;
    -w) write="${'$'}{args[i+1]}" ;;
    --data) data="${'$'}{args[i+1]}"; [ "$method" = GET ] && method=POST ;;
    -H) case "${'$'}{args[i+1]}" in *access-headers*) auth=1 ;; esac ;;
    https://*) url="${'$'}{args[i]}" ;;
  esac
done
[ "$data" = "@-" ] && cat > /dev/null
echo "$method $url" >> "$STUB_LOG"
case "$method $url" in
  "POST "*/cfd_tunnel) echo '{"success":true,"result":{"id":"tun-1"}}' ;;
  "POST "*/access/service_tokens) printf '{"success":true,"result":{"id":"tok-1","client_id":"%s","client_secret":"%s"}}\n' "$STUB_CLIENT_ID" "$STUB_CLIENT_SECRET" ;;
  "POST "*/access/apps) printf '{"success":true,"result":{"id":"app-1","aud":"%s"}}\n' "$STUB_AUD" ;;
  "POST "*/access/apps/app-1/policies) echo '{"success":true,"result":{"id":"pol-1"}}' ;;
  "GET "*/access/apps/app-1) printf '{"result":{"id":"app-1","domain":"%s","type":"self_hosted","service_auth_401_redirect":true,"aud":"%s"}}\n' "$STUB_APP_DOMAIN" "$STUB_AUD" ;;
  "GET "*/access/apps/app-1/policies) printf '{"result":[{"decision":"%s","include":[{"service_token":{"token_id":"tok-1"}}]}]}\n' "$STUB_POLICY_DECISION" ;;
  "POST "*/dns_records) echo '{"success":true,"result":{"id":"dns-1"}}' ;;
  "GET "*/cfd_tunnel/tun-1) echo '{"result":{"name":"research-node-gpu-01","status":"healthy"}}' ;;
  "GET "*"/dns_records?name="*) echo '{"result":[{"type":"CNAME","content":"tun-1.cfargotunnel.com","proxied":true}]}' ;;
  "GET "*/v1/models)
    if [ -n "$write" ]; then printf 401
    elif [ -n "$auth" ] && [ "$STUB_AUTH_PROBE" = ok ]; then echo '{"data":[{"id":"m"}]}'
    else echo '{"error":"forbidden"}'; exit 22; fi ;;
  "DELETE "*/) echo "empty id" >&2; exit 22 ;;
  "DELETE "*) echo '{"success":true}' ;;
  *) echo "unexpected $method $url" >&2; exit 22 ;;
esac
`;

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((d) => rm(d, { recursive: true, force: true }))
  );
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'research-packet-shell-'));
  directories.push(root);
  const { files } = await nodeAddPacket(input);
  const packetDir = join(root, 'packet');
  for (const [name, text] of Object.entries(files)) {
    await mkdir(join(packetDir, name, '..'), { recursive: true });
    await writeFile(join(packetDir, name), text);
  }
  const bin = join(root, 'bin');
  await mkdir(bin);
  await writeFile(join(bin, 'curl'), stubCurl);
  await chmod(join(bin, 'curl'), 0o755);
  const custody = join(root, 'custody');
  await mkdir(custody, { mode: 0o700 });
  await writeFile(join(root, 'api-auth'), 'Authorization: Bearer fixture\n');
  const blocks = [...files['PACKET.md']!.matchAll(/```sh\n([\s\S]*?)```/g)].map(
    (match) => match[1]!
  );
  const log = join(root, 'curl.log');
  await writeFile(log, '');
  const run = (block: string, env: Record<string, string> = {}) => {
    const result = spawnSync('bash', ['-c', block], {
      cwd: packetDir,
      encoding: 'utf8',
      env: {
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        HOME: root,
        CUSTODY_DIR: custody,
        CF_API_AUTH_HEADER_FILE: join(root, 'api-auth'),
        CLOUDFLARE_ACCOUNT_ID: 'acct-1',
        CLOUDFLARE_ZONE_ID: 'zone-1',
        STUB_LOG: log,
        STUB_AUD: aud,
        STUB_CLIENT_ID: clientId,
        STUB_CLIENT_SECRET: clientSecret,
        STUB_APP_DOMAIN: input.tunnelHostname,
        STUB_POLICY_DECISION: 'non_identity',
        STUB_AUTH_PROBE: 'ok',
        ...env,
      },
    });
    return { code: result.status, out: `${result.stdout}${result.stderr}` };
  };
  const calls = async () =>
    (await readFile(log, 'utf8')).split('\n').filter(Boolean);
  return { root, custody, blocks, run, calls };
}

async function custodyText(custody: string, name: string): Promise<string> {
  return existsSync(join(custody, name))
    ? readFile(join(custody, name), 'utf8')
    : '';
}

// Each test runs several bash blocks with jq; a loaded host needs more than the default 5s.
describe.skipIf(!haveTools)(
  'provider packet shell blocks (stub curl, fixtures only)',
  { timeout: 180_000 },
  () => {
    test('every shell block starts with set -euo pipefail and umask 077', async () => {
      const { blocks } = await fixture();
      expect(blocks).toHaveLength(4);
      for (const block of blocks)
        expect(block.startsWith(`${shellPreamble}\n`)).toBe(true);
    });

    test('a failed Access readback stops step 2 before DNS, and Restore then removes the rest with no empty-id DELETE', async () => {
      for (const [name, env] of [
        ['application readback', { STUB_APP_DOMAIN: 'other.example.com' }],
        ['policy readback', { STUB_POLICY_DECISION: 'allow' }],
      ] as const) {
        const { custody, blocks, run, calls } = await fixture();
        const step2 = run(blocks[1]!, env);
        expect(step2.code, name).not.toBe(0);
        expect(step2.out, name).toContain('STOP: Access');
        expect(existsSync(join(custody, 'dns.json')), name).toBe(false);
        expect(
          (await calls()).filter((call) => call.includes('/dns_records')),
          name
        ).toEqual([]);

        const before = (await calls()).length;
        const restore = run(blocks[3]!);
        expect(restore.code, `${name}: ${restore.out}`).toBe(0);
        const deletes = (await calls()).slice(before);
        expect(deletes, name).toEqual([
          'DELETE https://api.cloudflare.com/client/v4/accounts/acct-1/access/apps/app-1/policies/pol-1',
          'DELETE https://api.cloudflare.com/client/v4/accounts/acct-1/access/apps/app-1',
          'DELETE https://api.cloudflare.com/client/v4/accounts/acct-1/access/service_tokens/tok-1',
          'DELETE https://api.cloudflare.com/client/v4/accounts/acct-1/cfd_tunnel/tun-1/connections',
          'DELETE https://api.cloudflare.com/client/v4/accounts/acct-1/cfd_tunnel/tun-1',
        ]);
      }
    });

    test('Restore runs in a fresh shell however far step 2 got, skipping absent or empty custody files', async () => {
      const { custody, blocks, run, calls } = await fixture();
      expect(run(blocks[3]!).code).toBe(0);
      expect(await calls()).toEqual([]);

      await writeFile(
        join(custody, 'tunnel.json'),
        '{"result":{"id":"tun-1"}}'
      );
      await writeFile(join(custody, 'access-app.json'), '{"result":null}');
      await writeFile(join(custody, 'access-policy.json'), '');
      const partial = run(blocks[3]!);
      expect(partial.code, partial.out).toBe(0);
      expect(partial.out).toContain('Restore: no id in access-app.json');
      expect(await calls()).toEqual([
        'DELETE https://api.cloudflare.com/client/v4/accounts/acct-1/cfd_tunnel/tun-1/connections',
        'DELETE https://api.cloudflare.com/client/v4/accounts/acct-1/cfd_tunnel/tun-1',
      ]);
      for (const call of await calls()) expect(call).not.toMatch(/\/$/);
    });

    test('a full run creates DNS last, and Restore deletes DNS first', async () => {
      const { custody, blocks, run, calls } = await fixture();
      const step2 = run(blocks[1]!);
      expect(step2.code, step2.out).toBe(0);
      const writes = (await calls()).map((call) => call.split('/v4/')[1]);
      expect(writes.at(-1)).toBe('zones/zone-1/dns_records');
      expect(existsSync(join(custody, 'dns.json'))).toBe(true);
      const before = (await calls()).length;
      expect(run(blocks[3]!).code).toBe(0);
      expect((await calls())[before]).toBe(
        'DELETE https://api.cloudflare.com/client/v4/zones/zone-1/dns_records/dns-1'
      );
      expect((await calls()).slice(before)).toHaveLength(6);
    });

    test('the client secret and client id reach only their custody files, never a receipt or the log', async () => {
      const { custody, blocks, run } = await fixture();
      const step2 = run(blocks[1]!);
      expect(step2.code, step2.out).toBe(0);
      const step3 = run(blocks[2]!, {
        TUNNEL_ID: 'tun-1',
        APP_ID: 'app-1',
        TOKEN_ID: 'tok-1',
      });
      expect(step3.code, step3.out).toBe(0);
      const receipt = await custodyText(custody, 'service-token.receipt.json');
      const parsed = JSON.parse(receipt) as { result: Record<string, unknown> };
      expect(parsed.result.id).toBe('tok-1');
      expect(parsed.result).not.toHaveProperty('client_id');
      expect(parsed.result).not.toHaveProperty('client_secret');
      expect(parsed.result.client_id_sha256_8).toMatch(/^[0-9a-f]{8}$/);
      const receipts = [
        receipt,
        await custodyText(custody, 'readback-receipt.txt'),
      ].join('\n');
      for (const value of [clientId, clientSecret]) {
        expect(receipts).not.toContain(value);
        expect(step2.out + step3.out).not.toContain(value);
      }
      expect(
        await custodyText(custody, 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET')
      ).toBe(`${clientSecret}\n`);
      expect(
        await custodyText(custody, 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_ID')
      ).toBe(`${clientId}\n`);
      expect(existsSync(join(custody, 'service-token.json'))).toBe(false);
      expect(existsSync(join(custody, 'access-headers'))).toBe(false);
      const lines = (await custodyText(custody, 'readback-receipt.txt'))
        .trim()
        .split('\n');
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/^access-headers: deleted \(\d{4}-\d\d-\d\dT/);
    });

    test('a failed authenticated probe still deletes access-headers through the trap and records it', async () => {
      const { custody, blocks, run } = await fixture();
      expect(run(blocks[1]!).code).toBe(0);
      const step3 = run(blocks[2]!, {
        TUNNEL_ID: 'tun-1',
        APP_ID: 'app-1',
        TOKEN_ID: 'tok-1',
        STUB_AUTH_PROBE: 'fail',
      });
      expect(step3.code).not.toBe(0);
      expect(existsSync(join(custody, 'access-headers'))).toBe(false);
      const receipt = await custodyText(custody, 'readback-receipt.txt');
      expect(receipt).toMatch(/^access-headers: deleted on exit \(\d{4}-/);
      for (const value of [clientId, clientSecret]) {
        expect(receipt).not.toContain(value);
        expect(step3.out).not.toContain(value);
      }
    });
  }
);

describe('provider packet text', () => {
  test('every Restore URL id is ${…:?}-guarded and its step is file-guarded', async () => {
    const { files } = await nodeAddPacket(input);
    const packet = files['PACKET.md']!;
    const restore = packet.slice(packet.indexOf('## 4. Restore'));
    const deletes = restore
      .split('\n')
      .filter((line) => line.includes('-X DELETE'));
    expect(deletes).toHaveLength(6);
    for (const line of deletes) {
      const url = /"https:\/\/[^"]+"/.exec(line)?.[0] ?? '';
      // Only the account and zone variables and ${<NAME>_ID:?} ids may appear.
      const rest = url
        .replaceAll('$CLOUDFLARE_ACCOUNT_ID', '')
        .replaceAll('$CLOUDFLARE_ZONE_ID', '')
        .replace(/\$\{(?:DNS|POLICY|APP|TOKEN|TUNNEL)_ID:\?\}/g, '');
      expect(url, line).toMatch(/_ID:\?\}/);
      expect(rest, line).not.toContain('$');
    }
    expect(restore.match(/^if \[ -n "\$[A-Z]+_ID" \]/gm)).toHaveLength(5);
    expect(restore).not.toContain('$(jq');
  });

  test('step 2 readbacks are fatal before DNS: jq -e with an explicit STOP and no || true', async () => {
    const { files } = await nodeAddPacket(input);
    const packet = files['PACKET.md']!;
    const step2 = packet.slice(
      packet.indexOf('## 2. Exact payloads'),
      packet.indexOf('## 3. Readback')
    );
    const readback = step2.slice(
      step2.indexOf('# 2e.'),
      step2.indexOf('# 2f.')
    );
    expect(readback.match(/\| jq -e --arg/g)).toHaveLength(2);
    expect(
      readback.match(
        /\|\| \{ echo 'STOP: Access [a-z]+ readback failed; run Restore' >&2; exit 1; \}/g
      )
    ).toHaveLength(2);
    expect(step2).not.toMatch(/\|\|\s*(?:true|:)\b/);
  });

  test('the service-token receipt drops the client secret and id, and only custody files hold them', async () => {
    const { files } = await nodeAddPacket(input);
    const packet = files['PACKET.md']!;
    expect(packet).toContain(
      `jq --arg h "$CLIENT_ID_SHA8" 'del(.result.client_secret, .result.client_id) | .result.client_id_sha256_8 = $h' "$CUSTODY_DIR/service-token.json" > "$CUSTODY_DIR/service-token.receipt.json" && rm "$CUSTODY_DIR/service-token.json"`
    );
    const writers = packet
      .split('\n')
      .filter((line) => /\.result\.client_(?:secret|id)'/.test(line));
    expect(writers).toEqual([
      `jq -er '.result.client_secret' "$CUSTODY_DIR/service-token.json" > "$CUSTODY_DIR/RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET"`,
      `jq -er '.result.client_id' "$CUSTODY_DIR/service-token.json" > "$CUSTODY_DIR/RESEARCH_NODE_GPU_01_ACCESS_CLIENT_ID"`,
    ]);
  });

  test('the cleanup trap is set before access-headers is written and records the deletion', async () => {
    const { files } = await nodeAddPacket(input);
    const packet = files['PACKET.md']!;
    const trap = packet.indexOf('trap \'rm -f "$CUSTODY_DIR/access-headers";');
    const write = packet.indexOf('> "$CUSTODY_DIR/access-headers"');
    expect(trap).toBeGreaterThan(-1);
    expect(write).toBeGreaterThan(trap);
    const line = packet.slice(trap, packet.indexOf('\n', trap));
    expect(line).toContain(
      'printf "access-headers: deleted on exit (%s)\\n" "$(date -u +%FT%TZ)" >> "$CUSTODY_DIR/readback-receipt.txt"'
    );
    expect(line.endsWith("' EXIT")).toBe(true);
  });
});
