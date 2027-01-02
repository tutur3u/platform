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
import { createPostEmailMediaUrl as mediaUrl } from '@/lib/post-email-media';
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

it('does not call homework undone that is still to be handed in', async () => {
  const render = (handIn: boolean, isHomeworkDone: boolean) =>
    renderPostEmail({
      ...props,
      isHomeworkDone,
      post: { ...props.post, handIn },
    });
  const waiting = await render(true, false);
  expect(waiting).not.toMatch(/CHƯA LÀM|INCOMPLETED/);
  expect(await render(true, true)).toMatch(/ĐÃ LÀM[^]*HOMEWORK COMPLETED/);
  expect(await render(false, false)).toMatch(/CHƯA LÀM[^]*INCOMPLETED/);
});

it('shows formatted text, images and links to videos in both languages', async () => {
  const html = await renderPostEmail({
    ...props,
    post: {
      ...props.post,
      formatted: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Read <b>', marks: [{ type: 'bold' }] },
            ],
          },
          {
            type: 'media',
            attrs: { mediaId: 'photo', kind: 'image', width: 800, height: 600 },
          },
          {
            type: 'media',
            attrs: { mediaId: 'clip', kind: 'video', width: 800, height: 600 },
          },
          { type: 'youtube', attrs: { videoId: 'abcdefghijk' } },
        ],
      },
    },
  });
  expect(html).not.toContain('Reading &amp; writing');
  expect(html.split('<strong>Read &lt;b&gt;</strong>')).toHaveLength(3);
  expect(html.split(`src="${mediaUrl('photo')}"`)).toHaveLength(3);
  expect(html.split(`href="${mediaUrl('clip')}"`)).toHaveLength(3);
  expect(html).not.toContain('<video');
  expect(html).toContain('Xem video');
  expect(html).toContain('Watch the video');
  expect(html).toContain('https://www.youtube.com/watch?v=abcdefghijk');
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
