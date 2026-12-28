import { join } from 'node:path';
import { POLICY } from '../src/main/pages/files';

/**
 * Shows the built pages in a browser, with made-up entries in memory instead of this Mac's store: `bun build.ts && bun
 * samples.ts`, then open the address it prints. For work on a page and for its tests. The app itself never runs it.
 */
const OUT = join(import.meta.dir, '../dist/pages');
const list: Record<string, { file: string; type: string }> = await Bun.file(join(OUT, 'list.json')).json();
const built = await Bun.build({ entrypoints: [join(import.meta.dir, 'src/samples-store.ts')], target: 'browser', format: 'iife' });
const store = await built.outputs[0]!.text();

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.env.PORT ?? 0),
  async fetch(request) {
    const { pathname } = new URL(request.url);
    // The same rules as in the app, so that what works here has a chance to work there.
    const headers = { 'content-security-policy': POLICY, 'x-content-type-options': 'nosniff' };
    if (pathname === '/samples.js') return new Response(store, { headers: { ...headers, 'content-type': 'text/javascript; charset=utf-8' } });
    const found = Object.hasOwn(list, pathname) ? list[pathname] : undefined;
    if (!found) return new Response(null, { status: 404, headers });
    const file = Bun.file(join(OUT, found.file));
    const body = pathname === '/' ? (await file.text()).replace('</title>', '</title>\n    <script src="/samples.js"></script>') : file;
    return new Response(body, { headers: { ...headers, 'content-type': found.type } });
  },
});
console.log(`${server.url}#/settings`);
