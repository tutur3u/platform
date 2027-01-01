// Stands in for a model server on another computer, written on the socket itself so that every connection is counted,
// also one that never asks anything. It is reached by this computer's own address in its network, never the internet.
import { createHash } from 'node:crypto';
import { createServer, type Socket } from 'node:net';
import { networkInterfaces } from 'node:os';

/** The first address of this computer that others in its network see. */
export const own = Object.values(networkInterfaces()).flatMap((list) => list ?? []).find(({ family, internal, address }) => family === 'IPv4' && !internal && !address.startsWith('169.254.'))?.address;

const reply = (body: string, status = '200 OK', type = 'application/json') => `HTTP/1.1 ${status}\r\ncontent-type: ${type}\r\ncontent-length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;

export async function awayServer(hostname: string) {
  const heard: string[] = [];
  const open = new Set<Socket>();
  const seen = { connections: 0, holds: false, model: false, cuts: false };
  const answer = (socket: Socket, path: string, head: string) => {
    heard.push(path);
    if (path === '/hang' || (['/api/chat', '/api/v1/models/download'].includes(path) && seen.holds)) return;
    if (path === '/stream') return socket.write('HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\ncontent-length: 1000\r\n\r\nfirst');
    if (path === '/socket') {
      const key = /^sec-websocket-key: *(\S+)/im.exec(head)?.[1] ?? '';
      const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
      return socket.write(`HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: ${accept}\r\n\r\n`);
    }
    if (path === '/api/v1/models' && seen.model) return socket.write(reply(JSON.stringify({ models: [{ key: 'invented', type: 'llm', size_bytes: 1, loaded_instances: [] }] })));
    if (path === '/api/v1/models/download') return socket.write(reply(JSON.stringify({ job_id: 'made-up', status: 'downloading' })));
    if (path.startsWith('/api/v1/models/download/status/') && seen.cuts) return socket.write('HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 100\r\n\r\n{"status":');
    if (path === '/api/v1/models/download/status/made-up') return socket.write(reply(JSON.stringify({ status: 'downloading' })));
    if (path === '/api/show') return socket.write(reply(JSON.stringify({ details: { format: 'gguf' } })));
    if (path === '/api/chat') return socket.write(reply(JSON.stringify({ message: { role: 'assistant', content: 'arrived' }, done: true, done_reason: 'stop', prompt_eval_count: 1, eval_count: 1 })));
    return socket.write(path === '/ok' ? reply('arrived', '200 OK', 'text/plain') : reply('{}', '404 Not Found'));
  };
  const server = createServer((socket) => {
    seen.connections += 1;
    open.add(socket);
    let rest = '';
    let talks = false;
    socket.on('error', () => {});
    socket.on('close', () => open.delete(socket));
    socket.on('data', (bytes) => {
      if (talks) return;
      rest += bytes.toString('latin1');
      for (;;) {
        const end = rest.indexOf('\r\n\r\n');
        if (end < 0) return;
        const head = `${rest.slice(0, end)}\r\n`;
        const size = Number(/^content-length: *(\d+)/im.exec(head)?.[1] ?? 0);
        if (rest.length < end + 4 + size) return;
        rest = rest.slice(end + 4 + size);
        const path = head.split(' ')[1] ?? '';
        talks = path === '/socket';
        answer(socket, path, head);
      }
    });
  });
  await new Promise<void>((ready, reject) => { server.once('error', reject); server.listen(0, hostname, ready); });
  const { port } = server.address() as { port: number };
  return {
    heard, seen, open, address: `http://${hostname}:${port}`,
    close: () => { for (const socket of open) socket.destroy(); server.close(); },
  };
}
