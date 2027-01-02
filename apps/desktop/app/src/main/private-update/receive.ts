import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, lstatSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  statfs,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type { UpdateProgress } from '../../shared/updates.ts';
import { createMeter } from '../update-core/meter.ts';
import { CHUNK, eligible, requireUpdate } from './approval.ts';
import { watchArriving } from './arriving.ts';
import {
  decrypt,
  download,
  type Offer,
  type OwnerFeed,
  stillOffered,
} from './github.ts';
import { compatible, type Info, NAME, pin, type Pin } from './policy.ts';
import { directory, read, slot, verify } from './stage.ts';

const execute = promisify(execFile);
export const cache = (root: string, expected: Pin) =>
  join(root, 'download-' + expected.cdHash);

async function* checked(
  file: string,
  size: number,
  sha256: string,
  active: () => boolean
) {
  const info = lstatSync(file);
  requireUpdate(
    info.isFile() &&
      info.uid === process.getuid?.() &&
      info.nlink === 1 &&
      info.size === size
  );
  const hash = createHash('sha256');
  let count = 0;
  for await (const part of createReadStream(file)) {
    count += part.length;
    requireUpdate(active() && count <= size);
    hash.update(part);
    yield part;
  }
  requireUpdate(count === size && hash.digest('hex') === sha256);
}

export async function assemble(
  dir: string,
  offer: Offer,
  active: () => boolean
) {
  const { cipher } = offer.record;
  const digest = createHash('sha256');
  async function* chunks() {
    for (const [i, hash] of cipher.chunks.entries()) {
      const length = Math.min(CHUNK, cipher.size - i * CHUNK);
      for await (const part of checked(
        join(dir, String(i)),
        length,
        hash,
        active
      )) {
        digest.update(part);
        yield part;
      }
    }
    requireUpdate(digest.digest('hex') === cipher.sha256);
  }
  const target = join(dir, 'app.age');
  await pipeline(
    chunks(),
    createWriteStream(target, { flags: 'wx', mode: 0o600 })
  );
  return target;
}

export function received(root: string, expected: Pin) {
  const folder = cache(root, expected);
  if (!lstatSync(folder, { throwIfNoEntry: false })) return false;
  directory(folder);
  const candidate = pin(read(join(folder, 'manifest.json')), expected.arch);
  requireUpdate(JSON.stringify(candidate) === JSON.stringify(expected));
  return true;
}

export type Source = {
  download: typeof download;
  decrypt(cipher: string, zip: string): Promise<void>;
  unpack(zip: string, target: string): Promise<void>;
  assess: typeof verify;
  confirm: typeof stillOffered;
};

export function source(feed: OwnerFeed): Source {
  return {
    download,
    decrypt: (cipher, zip) =>
      decrypt(
        join(process.resourcesPath, 'updates/age'),
        feed.ageSha256,
        cipher,
        zip
      ),
    async unpack(zip, target) {
      await execute('/usr/bin/ditto', ['-x', '-k', zip, target], {
        timeout: 120000,
        env: { LC_ALL: 'C' },
      });
    },
    assess: verify,
    confirm: stillOffered,
  };
}

export async function receive(
  root: string,
  current: Info,
  offer: Offer,
  active: () => boolean,
  from: Source,
  /** Only for the person. Nothing here depends on it. */
  progress?: (now: UpdateProgress) => void
) {
  directory(root);
  const { record, authority } = offer;
  const expected = record.pin;
  const allowed = () => active() && Date.now() < record.expires;
  requireUpdate(allowed() && eligible(record, current.TuturuuuBuild));
  if (
    received(root, expected) ||
    lstatSync(slot(root, expected), { throwIfNoEntry: false })
  )
    return;
  const { bsize, bavail } = await statfs(root);
  requireUpdate(bsize * bavail > 5 * record.cipher.size + 2 ** 30);
  const dir = await mkdtemp(join(root, '.receive-'));
  try {
    const meter = createMeter(record.cipher.size, progress);
    const stop = watchArriving(dir, meter);
    const tip = await from.download(dir, offer).finally(stop);
    requireUpdate(tip === authority.tip);
    const cipher = await assemble(dir, offer, allowed);
    meter.finish();
    const zip = join(dir, 'app.zip');
    requireUpdate(allowed());
    await from.decrypt(cipher, zip);
    for await (const _part of checked(
      zip,
      record.size,
      record.archive,
      allowed
    )) {
      // Read the entire plaintext before the extractor can see any of it.
    }
    const ready = join(dir, 'ready');
    await mkdir(ready, { mode: 0o700 });
    await from.unpack(zip, ready);
    requireUpdate((await readdir(ready)).join() === NAME);
    compatible(
      current,
      await from.assess(join(ready, NAME), expected),
      expected
    );
    await writeFile(join(ready, 'manifest.json'), JSON.stringify(expected), {
      mode: 0o600,
      flag: 'wx',
    });
    await from.confirm(authority);
    requireUpdate(allowed() && !received(root, expected));
    await rename(ready, cache(root, expected));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
