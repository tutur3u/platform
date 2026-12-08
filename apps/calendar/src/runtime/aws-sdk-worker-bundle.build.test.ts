import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { awsSdkWorkerEntriesPlugin } from '@tuturuuu/start-bridge/vite/aws-worker-entries';
import { createBuilder } from 'vite';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

// The invitation sender goes through SESClient from @aws-sdk/client-ses. This
// builds that client into a Worker-style server bundle with Calendar's export
// conditions and runs a SendRawEmail round trip against a stubbed fetch whose
// response is the SES XML body, so client construction, signing and the XML
// parser all run in the emitted code. The entry imports the client by absolute
// path, so the scratch directory needs no node_modules of its own.
const requireFromEmailService = createRequire(
  new URL('../../../../packages/email-service/package.json', import.meta.url)
);
const sesEntry = join(
  dirname(requireFromEmailService.resolve('@aws-sdk/client-ses/package.json')),
  'dist-es',
  'index.js'
);

const root = mkdtempSync(join(tmpdir(), 'calendar-ses-worker-'));
writeFileSync(
  join(root, 'entry.js'),
  `import { SESClient, SendRawEmailCommand } from ${JSON.stringify(sesEntry)};
export async function send() {
  const client = new SESClient({
    region: 'us-east-1',
    credentials: { accessKeyId: 'AKIAFIXTURE', secretAccessKey: 'fixture-secret' },
    maxAttempts: 1,
  });
  return client.send(new SendRawEmailCommand({
    Source: 'sender@example.test',
    Destinations: ['guest@example.test'],
    RawMessage: { Data: new TextEncoder().encode('Subject: x\\r\\n\\r\\nbody') },
  }));
}
`
);

const SES_RESPONSE =
  '<SendRawEmailResponse xmlns="http://ses.amazonaws.com/doc/2010-12-01/">' +
  '<SendRawEmailResult><MessageId>0100fixture-message-id-000000</MessageId></SendRawEmailResult>' +
  '<ResponseMetadata><RequestId>fixture-request</RequestId></ResponseMetadata>' +
  '</SendRawEmailResponse>';

async function buildWorkerBundle(withPlugin: boolean, outDir: string) {
  const builder = await createBuilder({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: withPlugin ? [awsSdkWorkerEntriesPlugin()] : [],
    environments: {
      ssr: {
        resolve: {
          noExternal: true,
          conditions: ['workerd', 'worker', 'module', 'browser'],
        },
        build: {
          ssr: join(root, 'entry.js'),
          outDir: join(root, outDir),
          rollupOptions: { platform: 'neutral' },
        },
      },
    },
  });
  const ssr = builder.environments.ssr;
  if (!ssr) throw new Error('missing ssr environment');
  await builder.build(ssr);
  const dir = join(root, outDir);
  const file = readdirSync(dir).find((name) => /\.m?js$/u.test(name));
  if (!file) throw new Error('no emitted bundle');
  return join(dir, file);
}

const realFetch = globalThis.fetch;

// Every case runs against a stub: no request ever reaches a real endpoint.
function stubFetch(requests: string[]) {
  globalThis.fetch = (async (input: Request | string | URL) => {
    requests.push(input instanceof Request ? input.url : String(input));
    return new Response(SES_RESPONSE, {
      status: 200,
      headers: { 'content-type': 'text/xml' },
    });
  }) as typeof fetch;
}
afterEach(() => {
  globalThis.fetch = realFetch;
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('SES client in a Worker server bundle', () => {
  it('fails to send without the Worker entries', async () => {
    const bundle = await buildWorkerBundle(false, 'without');
    expect(readFileSync(bundle, 'utf8')).toContain('node-only');
    const requests: string[] = [];
    stubFetch(requests);
    const attempt = async () => {
      const { send } = await import(pathToFileURL(bundle).href);
      return send();
    };
    await expect(attempt()).rejects.toThrow();
    expect(requests).toEqual([]);
  }, 120_000);

  it('sends and parses the SES response with the Worker entries', async () => {
    const bundle = await buildWorkerBundle(true, 'with');
    const requests: string[] = [];
    stubFetch(requests);

    const { send } = await import(pathToFileURL(bundle).href);
    const response = await send();

    expect(requests).toHaveLength(1);
    const url = new URL(requests[0] ?? '');
    expect(url.protocol).toBe('https:');
    expect(url.hostname).toBe('email.us-east-1.amazonaws.com');
    expect(response.MessageId).toBe('0100fixture-message-id-000000');
    expect(response.$metadata.httpStatusCode).toBe(200);
  }, 120_000);
});
