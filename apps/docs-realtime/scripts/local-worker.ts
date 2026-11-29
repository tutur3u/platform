import assert from 'node:assert/strict';
import { join } from 'node:path';

export function localWorker({
  root,
  origin,
  base,
  ticketSecret,
  serviceSecret,
  stopSecret,
  documentIds,
}: {
  root: string;
  origin: string;
  base: string;
  ticketSecret: string;
  serviceSecret: string;
  stopSecret: string;
  documentIds: readonly string[];
}) {
  let worker: ReturnType<typeof Bun.spawn> | undefined;
  async function close() {
    if (!worker) return;
    worker.kill('SIGTERM');
    await worker.exited;
    worker = undefined;
  }

  async function start(enabled = true) {
    const envFile = join(root, 'local.env');
    await Bun.write(
      envFile,
      [
        `DOCS_REALTIME_TICKET_SECRET=${ticketSecret}`,
        `DOCS_REALTIME_SERVICE_SECRET=${serviceSecret}`,
        `DOCS_REALTIME_STOP_SECRET=${stopSecret}`,
      ].join('\n'),
      { createPath: false }
    );
    worker = Bun.spawn(
      [
        'node',
        '../../node_modules/wrangler/bin/wrangler.js',
        'dev',
        '--local',
        '--config',
        'wrangler.jsonc',
        '--ip',
        '127.0.0.1',
        '--port',
        '8794',
        '--inspector-port',
        '0',
        '--persist-to',
        join(root, 'state'),
        '--env-file',
        envFile,
        '--var',
        `DOCS_REALTIME_ENABLED:${String(enabled)}`,
        '--var',
        `DOCS_REALTIME_DOCUMENT_IDS:${documentIds.join(',')}`,
        '--var',
        `DOCS_REALTIME_ORIGIN:${origin}`,
        '--var',
        `DOCS_REALTIME_API_URL:${process.env.DOCS_DRILL_PROXY_URL ?? origin}`,
      ],
      {
        env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
        stdout: 'inherit',
        stderr: 'inherit',
      }
    );
    let available = false;
    const deadline = Date.now() + 20_000;
    while (!available) {
      assert(
        worker.exitCode === null && Date.now() < deadline,
        'Wrangler did not become ready'
      );
      try {
        available = (await fetch(base)).status === 404;
      } catch {
        /* wait for loopback */
      }
      if (!available) await Bun.sleep(80);
    }
  }

  return { start, close };
}
