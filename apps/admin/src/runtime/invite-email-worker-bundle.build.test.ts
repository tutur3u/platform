import {
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createBuilder,
  loadConfigFromFile,
  type Plugin,
  type PluginOption,
} from 'vite';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

// The access invite is sent by SESEmailProvider. This builds that provider into
// a Worker-style server bundle with the start-bridge plugins from Admin's own
// Vite config, then sends through a stubbed fetch that answers with SES XML, so
// client construction, HTML sanitizing, signing and response parsing all run
// in the emitted code.
const fromEmailService = createRequire(
  new URL('../../../../packages/email-service/package.json', import.meta.url)
);
const provider = fileURLToPath(
  new URL(
    '../../../../packages/email-service/src/providers/ses.ts',
    import.meta.url
  )
);

const root = realpathSync(mkdtempSync(join(tmpdir(), 'admin-ses-worker-')));
writeFileSync(
  join(root, 'entry.ts'),
  `import { SESEmailProvider } from ${JSON.stringify(provider)};
export const send = () =>
  new SESEmailProvider({
    type: 'ses',
    region: 'us-east-1',
    accessKeyId: 'AKIAFIXTURE',
    secretAccessKey: 'fixture-secret',
  }).send({
    source: 'sender@example.test',
    recipients: { to: ['guest@example.test'], cc: [], bcc: [] },
    content: { subject: 'Access', html: '<p>You have access</p>' },
  });
`
);

const SES_RESPONSE =
  '<SendEmailResponse xmlns="http://ses.amazonaws.com/doc/2010-12-01/">' +
  '<SendEmailResult><MessageId>0100fixture-message-id-000000</MessageId></SendEmailResult>' +
  '<ResponseMetadata><RequestId>fixture-request</RequestId></ResponseMetadata>' +
  '</SendEmailResponse>';

async function flatten(options: PluginOption[]): Promise<Plugin[]> {
  const resolved = await Promise.all(options);
  const plugins: Plugin[] = [];
  for (const option of resolved) {
    if (Array.isArray(option)) plugins.push(...(await flatten(option)));
    else if (option) plugins.push(option as Plugin);
  }
  return plugins;
}

/**
 * Admin's AWS resolver plugins, taken from the config the Worker builds with.
 * Loaded at run time: a static import would add the config's Bun globals to
 * Admin's type program and change the type of `fetch` in every file.
 */
async function adminAwsPlugins() {
  const loaded = await loadConfigFromFile(
    { command: 'build', mode: 'production' },
    fileURLToPath(new URL('../../vite.config.mts', import.meta.url))
  );
  if (!loaded) throw new Error('Admin Vite config did not load');
  return (await flatten(loaded.config.plugins ?? [])).filter(({ name }) =>
    name.startsWith('tuturuuu-start-bridge:aws-')
  );
}

async function buildWorkerBundle() {
  const builder = await createBuilder({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: await adminAwsPlugins(),
    environments: {
      ssr: {
        resolve: {
          noExternal: [/@aws-sdk/u, /@smithy/u, /@tuturuuu/u],
          external: ['juice', 'sanitize-html'],
          conditions: ['workerd', 'worker', 'module', 'browser'],
        },
        build: {
          ssr: join(root, 'entry.ts'),
          outDir: join(root, 'out'),
          rollupOptions: {
            platform: 'neutral',
            output: {
              paths: {
                juice: pathToFileURL(fromEmailService.resolve('juice')).href,
                'sanitize-html': pathToFileURL(
                  fromEmailService.resolve('sanitize-html')
                ).href,
              },
            },
          },
        },
      },
    },
  });
  const ssr = builder.environments.ssr;
  if (!ssr) throw new Error('missing ssr environment');
  await builder.build(ssr);
  const file = readdirSync(join(root, 'out')).find((name) =>
    /^entry\.m?js$/u.test(name)
  );
  if (!file) throw new Error('no emitted bundle');
  return join(root, 'out', file);
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('access invite email in the Admin Worker bundle', () => {
  it('constructs the SES client, sends once and reads the message id', async () => {
    const bundle = await buildWorkerBundle();
    const hosts: string[] = [];
    globalThis.fetch = (async (input: Request | string | URL) => {
      hosts.push(
        new URL(input instanceof Request ? input.url : String(input)).hostname
      );
      return new Response(SES_RESPONSE, {
        status: 200,
        headers: { 'content-type': 'text/xml' },
      });
    }) as typeof fetch;

    const { send } = await import(pathToFileURL(bundle).href);
    const result = await send();

    expect(result).toMatchObject({
      success: true,
      messageId: '0100fixture-message-id-000000',
    });
    expect(hosts).toEqual(['email.us-east-1.amazonaws.com']);
  }, 120_000);
});
