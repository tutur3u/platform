// The store itself: gives out its files and nothing else. It listens on this
// computer only. `tailscale serve` shows it inside our private network.
// Usage: node serve.mjs STORE PORT ADDRESS[,ADDRESS]
// Only these devices of our network get an answer.
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const FILES = /^\/(?:offer|(?:lists|pieces)\/[a-f0-9]{64})$/;

/** A device has one of each kind, and may come with either. */
const ADDRESS = /^(100(\.\d{1,3}){3}|fd7a:115c:a1e0:[0-9a-f:]+)$/;

export function createStoreServer(store, devices) {
  const allowed = new Set(devices);
  const server = createServer(async (request, response) => {
    const end = (status) => {
      response.writeHead(status, { 'content-length': 0 });
      response.end();
    };
    // Tailscale marks what comes from the internet, if somebody ever opens it.
    if (request.headers['tailscale-funnel-request'] !== undefined)
      return end(404);
    // `tailscale serve` writes this itself. Without it, nobody gets anything.
    if (!allowed.has(request.headers['x-forwarded-for'])) return end(404);
    if (request.method !== 'GET' && request.method !== 'HEAD') return end(405);
    const path = request.url ?? '';
    if (!FILES.test(path)) return end(404);
    let file;
    try {
      file = await open(
        join(store, path),
        constants.O_RDONLY | constants.O_NOFOLLOW
      );
      const info = await file.stat();
      if (!info.isFile()) return end(404);
      const bytes = await file.readFile();
      response.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': bytes.length,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      response.end(request.method === 'HEAD' ? undefined : bytes);
    } catch (error) {
      end(error.code === 'ENOENT' || error.code === 'ELOOP' ? 404 : 500);
    } finally {
      await file?.close();
    }
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = 10_000;
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [store, port, devices = ''] = process.argv.slice(2);
  const addresses = devices.split(',');
  if (
    !store?.startsWith('/') ||
    !/^[1-9]\d{3,4}$/.test(port ?? '') ||
    !addresses.every((one) => ADDRESS.test(one))
  )
    throw new Error('Usage: serve.mjs STORE PORT ADDRESS[,ADDRESS]');
  createStoreServer(store, addresses).listen(Number(port), '127.0.0.1');
}
