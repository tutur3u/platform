import type { Dispatcher } from 'undici';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isPrivateManagedCronIp,
  type ManagedCronFetch,
  resolveSafeManagedCronAddress,
} from './network';
import {
  MANAGED_CRON_MAX_RESPONSE_CHARS,
  normalizeManagedCronDomain,
  validateManagedCronEndpointUrl,
} from './validation';

const mocks = vi.hoisted(() => ({
  callManagedCronRpc: vi.fn(),
  listEnabledManagedCronDomains: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('./domain-repository', () => ({
  listEnabledManagedCronDomains: (
    ...args: Parameters<typeof mocks.listEnabledManagedCronDomains>
  ) => mocks.listEnabledManagedCronDomains(...args),
}));
vi.mock('./rpc', () => ({
  callManagedCronRpc: (...args: Parameters<typeof mocks.callManagedCronRpc>) =>
    mocks.callManagedCronRpc(...args),
  ensureRpcArray: <T>(value: unknown): T[] =>
    Array.isArray(value) ? (value as T[]) : [],
}));

import { processDueManagedCronJobs } from './service';

function dispatcherForAddress(address: string) {
  return {
    address,
    close: vi.fn().mockResolvedValue(undefined),
  } as unknown as Dispatcher & { address: string };
}

describe('managed cron destination and bounds regressions', () => {
  beforeEach(() => {
    mocks.callManagedCronRpc.mockReset();
    mocks.listEnabledManagedCronDomains.mockReset();
    mocks.listEnabledManagedCronDomains.mockResolvedValue([
      'example.com',
      'xn--bcher-kva.example',
    ]);
  });

  it.each([
    // Non-HTTPS and scheme casing
    'http://hooks.example.com/run',
    'HTTP://hooks.example.com/run',
    'file:///etc/passwd',
    'ftp://hooks.example.com/run',
    'gopher://127.0.0.1:70/_1',
    'data:text/plain,hi',
    'javascript:alert(1)',
    // Credentials and port 0
    'https://user:pass@hooks.example.com/run',
    'https://user@hooks.example.com/run',
    'https://:pass@hooks.example.com/run',
    'https://hooks.example.com:0/run',
    // Private, loopback, link-local, unspecified IPv4 & non-canonical forms
    'https://0.0.0.0/',
    'https://10.0.0.1/',
    'https://100.64.0.1/',
    'https://127.0.0.1/',
    'https://169.254.169.254/latest/meta-data/',
    'https://172.16.0.1/',
    'https://192.168.1.1/',
    'https://224.0.0.1/',
    'https://2130706433/',
    'https://0x7f000001/',
    'https://0177.0.0.1/',
    'https://127.1/',
    'https://0/',
    // IPv6 loopback, unspecified, link-local, ULA, multicast, mapped, NAT64
    'https://[::]/',
    'https://[0:0:0:0:0:0:0:0]/',
    'https://[::1]/',
    'https://[0:0:0:0:0:0:0:1]/',
    'https://[fc00::1]/',
    'https://[fd12::1]/',
    'https://[fe80::1]/',
    'https://[fec0::1]/',
    'https://[ff02::1]/',
    'https://[100::1]/',
    'https://[2001:db8::1]/',
    'https://[2001:0db8::1]/',
    'https://[2002:7f00:1::]/',
    'https://[::ffff:127.0.0.1]/',
    'https://[::ffff:7f00:1]/',
    'https://[0:0:0:0:0:ffff:127.0.0.1]/',
    'https://[::127.0.0.1]/',
    'https://[::7f00:1]/',
    'https://[64:ff9b::127.0.0.1]/',
    'https://[64:ff9b::7f00:1]/',
    'https://[64:ff9b:1::1]/',
    // Local hostnames (including trailing dots)
    'https://localhost/',
    'https://localhost./',
    'https://sub.localhost./',
    'https://printer.local./',
    'https://metadata.google.internal/',
    'https://metadata.google.internal./',
    'https://localhost.localdomain/',
    'https://router.home.arpa/',
  ])('resolveSafeManagedCronAddress refuses %s before DNS', async (input) => {
    const resolveHost = vi.fn(async () => [
      { address: '93.184.216.34', family: 4 },
    ]);

    await expect(
      resolveSafeManagedCronAddress(new URL(input), resolveHost)
    ).rejects.toThrow();

    expect(resolveHost).not.toHaveBeenCalled();
  });

  it.each([
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '192.168.1.1',
    '::',
    '::1',
    '0:0:0:0:0:0:0:0',
    '0:0:0:0:0:0:0:1',
    '0:0:0:0:0:ffff:127.0.0.1',
    '0000:0000:0000:0000:0000:ffff:7f00:0001',
    '::7f00:1',
    '64:ff9b::7f00:1',
    'fe80::1%eth0',
    '::1%lo0',
    'fec0::1',
    'ff02::1',
    '100::1',
    '2001:0db8::1',
    '2002:7f00:1::',
  ])('refuses DNS resolution to non-public address %s', async (address) => {
    expect(isPrivateManagedCronIp(address)).toBe(true);
    await expect(
      resolveSafeManagedCronAddress(
        new URL('https://hooks.example.com/run'),
        async () => [
          { address: '93.184.216.34', family: 4 },
          { address, family: address.includes(':') ? 6 : 4 },
        ]
      )
    ).rejects.toThrow('private network');
  });

  it.each([
    'localhost',
    'localhost.',
    'sub.localhost',
    'printer.local',
    'metadata.google.internal',
    'router.home.arpa',
    '127.0.0.1',
    '[::1]',
    '2130706433',
  ])('normalizeManagedCronDomain refuses %s', (domain) => {
    expect(() => normalizeManagedCronDomain(domain)).toThrow();
  });

  it.each([
    ['https://[::1]/run', ['[::1]']],
    ['https://[2606:4700:4700::1111]/run', ['[2606:4700:4700::1111]']],
    ['https://2130706433/run', ['127.0.0.1']],
    ['https://localhost./run', ['localhost']],
    ['https://metadata.google.internal/run', ['google.internal']],
    ['https://hooks.example.com:0/run', ['example.com']],
    ['https://user:pass@hooks.example.com/run', ['example.com']],
    ['http://hooks.example.com/run', ['example.com']],
  ] as const)(
    'validateManagedCronEndpointUrl refuses %s',
    (input, allowedDomains) => {
      const result = validateManagedCronEndpointUrl(input, [...allowedDomains]);
      expect(result.ok).toBe(false);
    }
  );

  it('bounds streamed response reading instead of buffering unbounded bodies', async () => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    let reads = 0;
    const chunk = new TextEncoder().encode('a'.repeat(8192));
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          reads += 1;
          if (reads <= 100) controller.enqueue(chunk);
          else controller.close();
        },
        cancel,
      },
      { highWaterMark: 0 }
    );
    const recorded: Array<Record<string, unknown>> = [];
    mocks.callManagedCronRpc.mockImplementation(
      async (fn: string, args?: Record<string, unknown>) => {
        if (fn === 'managed_cron_claim_due_jobs') {
          return [
            {
              active: true,
              endpoint_url: 'https://hooks.example.com/large',
              headers_config: [],
              http_method: 'GET',
              id: 'job-large',
              name: 'Large response',
              retry_count: 0,
              schedule: '*/5 * * * *',
              schedule_timezone: 'UTC',
              timeout_ms: 5000,
              ws_id: 'ws-1',
            },
          ];
        }
        if (fn === 'managed_cron_load_secret_values') return [];
        if (fn === 'managed_cron_record_execution') {
          recorded.push(args ?? {});
          return null;
        }
        throw new Error(`Unexpected RPC ${fn}`);
      }
    );

    const summary = await processDueManagedCronJobs({
      network: {
        createDispatcher: (record) => dispatcherForAddress(record.address),
        fetchImpl: vi.fn(async () => new Response(body, { status: 200 })),
        resolveHost: vi.fn(async () => [
          { address: '93.184.216.34', family: 4 },
        ]),
      },
      runnerId: 'test-runner',
    });

    expect(summary.succeeded).toBe(1);
    expect(reads).toBeLessThan(10);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(String(recorded[0]?.p_response ?? '').length).toBe(
      MANAGED_CRON_MAX_RESPONSE_CHARS
    );
  });

  it('records timeout when endpoint exceeds job timeout_ms', async () => {
    const recorded: Array<Record<string, unknown>> = [];
    mocks.callManagedCronRpc.mockImplementation(
      async (fn: string, args?: Record<string, unknown>) => {
        if (fn === 'managed_cron_claim_due_jobs') {
          return [
            {
              active: true,
              endpoint_url: 'https://hooks.example.com/slow',
              headers_config: [],
              http_method: 'GET',
              id: 'job-slow',
              name: 'Slow',
              retry_count: 0,
              schedule: '*/5 * * * *',
              schedule_timezone: 'UTC',
              timeout_ms: 25,
              ws_id: 'ws-1',
            },
          ];
        }
        if (fn === 'managed_cron_load_secret_values') return [];
        if (fn === 'managed_cron_record_execution') {
          recorded.push(args ?? {});
          return null;
        }
        throw new Error(`Unexpected RPC ${fn}`);
      }
    );

    const fetchImpl: ManagedCronFetch = vi.fn(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        })
    );

    const summary = await processDueManagedCronJobs({
      network: {
        createDispatcher: (record) => dispatcherForAddress(record.address),
        fetchImpl,
        resolveHost: vi.fn(async () => [
          { address: '93.184.216.34', family: 4 },
        ]),
      },
      runnerId: 'test-runner',
    });

    expect(summary.timedOut).toBe(1);
    expect(recorded[0]?.p_status).toBe('timeout');
  });

  it.each([
    ['HTTPS://Hooks.Example.COM/run', 'hooks.example.com', '93.184.216.34', 4],
    [
      'https://hooks.example.com:443/run',
      'hooks.example.com',
      '2606:4700:4700::1111',
      6,
    ],
    ['https://bücher.example/run', 'xn--bcher-kva.example', '93.184.216.34', 4],
    [
      'https://hooks.example.com:8443/run',
      'hooks.example.com',
      '93.184.216.34',
      4,
    ],
  ] as const)(
    'allows legitimate allowlisted public HTTPS URL %s',
    async (input, expectedHost, address, family) => {
      const validation = validateManagedCronEndpointUrl(input, [
        'example.com',
        'xn--bcher-kva.example',
      ]);
      expect(validation.ok).toBe(true);
      expect(validation.hostname).toBe(expectedHost);

      const resolved = await resolveSafeManagedCronAddress(
        new URL(validation.url!),
        vi.fn(async () => [{ address, family }])
      );
      expect(resolved).toEqual({ address, family });
    }
  );
});
