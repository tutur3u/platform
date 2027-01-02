// What the feed of a trial answers, by the file map.json beside the release. It
// is read again for every question, so an offer can be taken back at any time.
// An entry is { text } or { file, cutAt, holdAt }: the connection ends after
// that part of the file, or waits there until the entry is gone.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const read = (folder) => {
  try {
    return JSON.parse(readFileSync(join(folder, 'map.json'), 'utf8'));
  } catch {
    return {};
  }
};

async function send(folder, path, entry, response, note) {
  const { size } = statSync(entry.file);
  const end = Math.floor(size * (entry.cutAt ?? entry.holdAt ?? 1));
  response.writeHead(200, {
    'content-type': 'application/zip',
    'content-length': size,
    'cache-control': 'no-store',
  });
  note('begins');
  let isOpen = true;
  response.on('close', () => {
    isOpen = false;
    note(response.writableFinished ? 'ends' : 'breaks off');
  });
  for await (const chunk of createReadStream(entry.file, { end: end - 1 })) {
    if (!isOpen) return;
    if (!response.write(chunk))
      await new Promise((resolve) => {
        response.once('drain', resolve);
        response.once('close', resolve);
      });
  }
  if (entry.holdAt) {
    note('holds');
    while (isOpen && read(folder)[path]?.holdAt) await sleep(200);
  }
  if (!isOpen) return;
  if (end < size) response.destroy();
  else response.end();
}

/** False without such a file, so that the usual answers stay as they are. */
export function answerByMap(folder, request, response, trace) {
  if (!existsSync(join(folder, 'map.json'))) return false;
  const [path] = String(request.url).split('?');
  const entry = read(folder)[path];
  const kind = path.endsWith('.zip') ? 'zip' : 'list';
  const note = (word) => trace(`${Date.now()} ${request.method} ${kind} ${word}`);
  if (!entry) {
    note(`missing ${path.slice(0, 80)}`);
    response.writeHead(404).end();
  } else if (entry.text !== undefined) {
    response.writeHead(200, {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    });
    response.on('finish', () => note('ends'));
    response.end(request.method === 'HEAD' ? '' : entry.text);
  } else if (request.method === 'HEAD') {
    response
      .writeHead(200, { 'content-length': statSync(entry.file).size })
      .end();
  } else
    void send(folder, path, entry, response, note).catch(() =>
      response.destroy()
    );
  return true;
}
