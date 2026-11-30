import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import rsc from '@vitejs/plugin-rsc';
import {
  createRunnableDevEnvironment,
  createServer,
  type InlineConfig,
  isRunnableDevEnvironment,
} from 'vite';
import { expect, it } from 'vitest';
import { renderPostEmail } from './render-post-email';

const props = {
  post: {
    title: 'Lesson <1>',
    content: 'Reading & writing',
    created_at: '2026-01-02T01:00:00Z',
  },
  groupName: 'Test class',
  username: 'Sample student',
  isHomeworkDone: true,
  notes: 'Sample note',
  timezone: 'America/Los_Angeles',
  unsubscribeUrl: 'https://example.test/unsubscribe?token=fixture',
};

function expectLessonEmail(html: string) {
  expect(html).toContain('Daily learning progress report');
  expect(html).toContain('Báo cáo tiến độ học tập theo ngày');
  expect(html).toContain('January 1, 2026');
  expect(html).toContain('Lesson &lt;1&gt;');
  expect(html).toContain('Reading &amp; writing');
  expect(html).toContain('Sample note');
  expect(html).toContain(`href="${props.unsubscribeUrl}"`);
}

it('renders the lesson email from the regular server environment', async () => {
  expectLessonEmail(await renderPostEmail(props));
});

it('renders the lesson email when called from the Vite RSC environment', async () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const config: InlineConfig = {
    configFile: false,
    envDir: false,
    root,
    resolve: {
      alias: { '@': fileURLToPath(new URL('../../', import.meta.url)) },
    },
    plugins: [react(), rsc({ serverHandler: false })],
    server: { middlewareMode: true, watch: null, ws: false },
    environments: {
      rsc: {
        dev: {
          createEnvironment: (name, resolvedConfig) =>
            createRunnableDevEnvironment(name, resolvedConfig),
        },
        optimizeDeps: { noDiscovery: true, include: [] },
      },
      ssr: {
        optimizeDeps: { noDiscovery: true, include: [] },
        resolve: {
          external: [
            'react',
            'react-dom',
            '@react-email/render',
            '@react-email/components',
          ],
        },
      },
    },
  };
  const server = await createServer(config);
  try {
    const environment = server.environments.rsc;
    if (!environment || !isRunnableDevEnvironment(environment)) {
      throw new Error('RSC environment is unavailable');
    }
    const renderer = await environment.runner.import<
      typeof import('./render-post-email')
    >(fileURLToPath(new URL('./render-post-email.ts', import.meta.url)));

    expectLessonEmail(await renderer.renderPostEmail(props));
  } finally {
    await server.close();
  }
});
