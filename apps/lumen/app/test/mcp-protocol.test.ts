import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseAccess, type RunInProject } from '../src/mcp/project';
import { Protocol } from '../src/mcp/protocol';
import { MAX_FRAME_BYTES, serve } from '../src/mcp/server';
import { toolset } from '../src/mcp/tools';
import { temporaryHome } from './helpers';

const modern = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
};
const request = (id: string | number, method: string, params: object = {}) => ({ jsonrpc: '2.0', id, method, params });
const init = (protocolVersion: string) => request(0, 'initialize', {
  protocolVersion, clientInfo: { name: 'Lumen test', version: '1' }, capabilities: {},
});
const ready = { jsonrpc: '2.0', method: 'notifications/initialized' };
const line = (value: unknown) => JSON.stringify(value) + '\n';
const noData: RunInProject = async () => { throw new Error('unexpected data access'); };

async function exchange(...chunks: Uint8Array[]) {
  const replies: string[] = [];
  async function* input() { yield* chunks; }
  await serve(input(), async (text) => { replies.push(text); }, toolset(parseAccess([]), noData));
  return replies.map((text) => JSON.parse(text));
}

test('legacy sessions negotiate a version, require initialized and never reply to notifications', async () => {
  for (const version of ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25', 'unknown']) {
    const replies = await exchange(Buffer.from([
      init(version), request(1, 'tools/list'), ready, request('two', 'ping'), request(3, 'tools/list'),
      request(4, 'invalid'), request(5, 'tools/call', { name: 'lumen_record_delete' }),
    ].map(line).join('')));
    expect(replies).toHaveLength(6);
    expect(replies[0].result.protocolVersion).toBe(version === 'unknown' ? '2025-11-25' : version);
    expect(replies[1].error.code).toBe(-32600);
    expect(replies[2]).toEqual({ id: 'two', jsonrpc: '2.0', result: {} });
    expect(replies[3].result.tools.every((tool: { annotations: { readOnlyHint: boolean } }) => tool.annotations.readOnlyHint)).toBe(true);
    expect(replies[4].error.code).toBe(-32601);
    expect(replies[5].error.code).toBe(-32602);
  }
});

test('discovery declares private freshness and a stateful session keeps its negotiated response shape', async () => {
  const replies = await exchange(Buffer.from([
    request(0, 'server/discover', { _meta: modern }),
    { ...init('2025-11-25'), params: { ...init('2025-11-25').params, _meta: modern } },
    ready, request(1, 'tools/list', { _meta: modern }),
  ].map(line).join('')));
  expect(replies[0].result).toMatchObject({
    ttlMs: 0, cacheScope: 'private', capabilities: { tools: {} },
  });
  expect(replies[1].result.protocolVersion).toBe('2025-11-25');
  expect(replies[1].result.resultType).toBeUndefined();
  expect(replies[2].result.tools.length).toBeGreaterThan(1);
  expect(replies[2].result.resultType).toBeUndefined();
});

test('only negotiated March 2025 sessions receive batched responses, excluding notifications', async () => {
  const batch = [request(1, 'ping'), ready, request(2, 'tools/list')];
  const replies = await exchange(Buffer.from([
    [init('2025-03-26')], init('2025-03-26'), ready, batch, [ready], Array(9).fill(request(4, 'ping')),
  ].map(line).join('')));
  expect(replies).toHaveLength(4);
  expect(replies[0].error.code).toBe(-32600);
  expect(replies[2]).toHaveLength(2);
  expect(replies[2][0].id).toBe(1);
  expect(replies[2][1].result.tools.length).toBeGreaterThan(1);
  expect(replies[3].error.code).toBe(-32600);
  const latest = await exchange(Buffer.from([init('2025-11-25'), ready, batch].map(line).join('')));
  expect(latest[1].error.code).toBe(-32600);
});

test('modern requests are stateless, require metadata and offer version recovery', async () => {
  const replies = await exchange(Buffer.from([
    request(1, 'tools/list', { _meta: modern }),
    request(2, 'server/discover', { _meta: modern }),
    request(3, 'tools/list'),
    request(4, 'server/discover', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } }),
    request(5, 'tools/list', { _meta: { ...modern, 'io.modelcontextprotocol/protocolVersion': 'unknown' } }),
    request(6, 'tools/call', { _meta: modern, name: 'lumen_project', arguments: { allowWrite: true } }),
  ].map(line).join('')));
  expect(replies[0].result).toMatchObject({ resultType: 'complete', ttlMs: 0, cacheScope: 'private' });
  expect(replies[1].result._meta['io.modelcontextprotocol/serverInfo'].name).toBe('lumen');
  expect(replies[1].result.supportedVersions).toContain('2026-07-28');
  expect(replies[2].error.code).toBe(-32602);
  expect(replies[3].error.code).toBe(-32602);
  expect(replies[4].error).toMatchObject({ code: -32022, data: { requested: 'unknown', supported: ['2026-07-28'] } });
  expect(replies[5].result).toMatchObject({ resultType: 'complete', isError: true });
  expect(replies[5].result.content[0].text).toContain('invalid_arguments');
});

test('bad JSON, invalid UTF-8, bad envelopes and oversized frames recover at the next newline', async () => {
  const ping = Buffer.from(line(request('Việt', 'ping', { _meta: modern })));
  const split = ping.indexOf('ệ') + 1;
  const replies = await exchange(
    Buffer.from('broken\n'), Buffer.of(255, 10), Buffer.from('[]\n'),
    Buffer.alloc(MAX_FRAME_BYTES, 32), Buffer.from('x\n'),
    ping.subarray(0, split), ping.subarray(split), Buffer.from('{}'),
  );
  expect(replies.map((item) => item.error?.code ?? item.id)).toEqual([-32700, -32700, -32600, -32600, 'Việt']);
});

test('cancellation interrupts active work, skips queued work and keeps ping responsive under load', async () => {
  const started = Promise.withResolvers<void>();
  let calls = 0;
  const pending: RunInProject = async (signal) => {
    calls++;
    started.resolve();
    return new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
    });
  };
  const replies: object[] = [];
  const protocol = new Protocol(toolset(parseAccess([]), pending), async (message) => { replies.push(message); });
  const call = (id: number) => protocol.receive(request(id, 'tools/call', { _meta: modern, name: 'lumen_project' }));
  await call(1);
  await started.promise;
  for (let id = 2; id <= 9; id++) await call(id);
  await call(1);
  await protocol.receive(request(10, 'ping', { _meta: modern }));
  for (let requestId = 8; requestId >= 1; requestId--) {
    await protocol.receive({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId } });
  }
  await protocol.drain();
  expect(calls).toBe(1);
  expect(replies).toHaveLength(3);
  expect(replies[0]).toMatchObject({ id: 9, error: { code: -32000 } });
  expect(replies[1]).toMatchObject({ id: null, error: { code: -32600 } });
  expect(replies[2]).toMatchObject({ id: 10, result: { resultType: 'complete' } });
});

test('client packages resolve the shared skill and launch with neither additional permission', () => {
  const read = (path: string) => readFileSync(join(import.meta.dir, '../integrations', path), 'utf8');
  const catalog = JSON.parse(read('.agents/plugins/marketplace.json'));
  const folder = catalog.plugins[0].source.path;
  const codex = JSON.parse(read(folder + '/.codex-plugin/plugin.json'));
  const claude = JSON.parse(read(folder + '/.claude-plugin/plugin.json'));
  expect(codex.name).toBe('lumen');
  expect(claude.name).toBe(codex.name);
  expect(read(folder + '/' + codex.skills + 'lumen/SKILL.md')).toContain('lumen_project');
  const config = JSON.parse(read(folder + '/' + codex.mcpServers));
  expect(config.mcpServers).toEqual({ lumen: { command: 'lumen-mcp', args: [] } });
  expect(JSON.parse(read('t3.json'))).toEqual(config);
  expect(Bun.TOML.parse(read('codex.toml'))).toEqual({ mcp_servers: config.mcpServers });
});

test('the packaged launcher runs from a foreign directory with machine-only stdout and an isolated Lumen home', async () => {
  const temp = temporaryHome();
  try {
    const root = join(import.meta.dir, '..');
    const child = Bun.spawn([join(root, 'integrations/bin/lumen-mcp')], {
      cwd: temp.home,
      env: {
        HOME: temp.home, LUMEN_HOME: join(temp.home, 'data'), LUMEN_KEYCHAIN: 'off',
        PATH: [dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
      },
      stdin: 'pipe', stdout: 'pipe', stderr: 'pipe',
    });
    const output = new Response(child.stdout).text();
    const errors = new Response(child.stderr).text();
    child.stdin.write([init('2025-11-25'), ready, request(1, 'tools/list'),
      request(2, 'tools/call', { name: 'lumen_project' })].map(line).join(''));
    await child.stdin.end();
    expect(await child.exited).toBe(0);
    expect(await errors).toBe('');
    const replies = (await output).trim().split('\n').map((text) => JSON.parse(text));
    expect(replies).toHaveLength(3);
    expect(replies[0].result.serverInfo.name).toBe('lumen');
    expect(replies[1].result.tools.length).toBeGreaterThan(5);
    expect(JSON.parse(replies[2].result.content[0].text)).toMatchObject({ project: { name: 'General' }, write: false, provider: false });
  } finally { temp.cleanup(); }
}, 15_000);
