import { constants, lstatSync } from 'node:fs';
import {
  chmod,
  copyFile,
  type FileHandle,
  mkdir,
  mkdtemp,
  open,
  readdir,
  rename,
  rm,
  statfs,
  symlink,
} from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { brotliDecompress } from 'node:zlib';
import type { UpdateProgress } from '../../shared/updates.ts';
import { flush, isThere, makeFolder } from '../this-mac/disk.ts';
import { type Entry, type FileList, readList } from './list.ts';
import { isHash, must, type Offer, OfferOver, UpdateFailed } from './offer.ts';
import { type Index, indexOf, inOrder, LARGEST, sha256 } from './pieces.ts';
import type { Store } from './store.ts';

const unpack = promisify(brotliDecompress);
/** The way to the store can be long, so several pieces are asked for at once. */
const AT_ONCE = 12;
/** Left free for the person, whatever an update needs. */
const SPARE = 1024 ** 3;

type Job = {
  /** The folder of the updater, outside of the data of the app. */
  root: string;
  /** The name of the app folder, such as "Tuturuuu (Dev).app". */
  name: string;
  /** The app that runs, for the pieces that it has already. */
  installed: string;
  offer: Offer;
  store: Store;
  signal: AbortSignal;
  /** macOS has to find our signature on exactly this app, or this throws. */
  assess(app: string, offer: Offer): Promise<void>;
  progress?(now: UpdateProgress): void;
  now?(): number;
  free?(root: string): Promise<number>;
};

export const slotOf = (root: string, offer: Pick<Offer, 'cdHash'>): string =>
  join(root, `stage-${offer.cdHash}`);

const freeIn = async (root: string): Promise<number> => {
  const { bsize, bavail } = await statfs(root);
  return bsize * bavail;
};

/** A folder of this user alone, and no link to another place. */
function own(path: string): void {
  const info = lstatSync(path);
  must(
    info.isDirectory() &&
      info.uid === process.getuid?.() &&
      (info.mode & 0o077) === 0,
    'unknown'
  );
}

const isFull = (error: unknown) =>
  (error as NodeJS.ErrnoException | null)?.code === 'ENOSPC';

/** Loads what is missing. A piece that is here stays for the next attempt. */
async function load(
  job: Job,
  folder: string,
  missing: ReadonlyMap<string, number>,
  check: () => void
): Promise<void> {
  const left = [...missing].filter(([hash, size]) => {
    const info = lstatSync(join(folder, hash), { throwIfNoEntry: false });
    return !(info?.isFile() && info.size === size);
  });
  const total = [...missing.values()].reduce((sum, size) => sum + size, 0);
  let done = total - left.reduce((sum, [, size]) => sum + size, 0);
  job.progress?.({ done, total });
  // The first one that fails ends the others, and they end before this returns.
  const failed = new AbortController();
  const signal = AbortSignal.any([job.signal, failed.signal]);
  const worker = async () => {
    for (let next = left.pop(); next; next = left.pop()) {
      const [hash, size] = next;
      try {
        check();
        signal.throwIfAborted();
        const packed = await job.store.piece(hash, signal);
        const bytes = await unpack(packed, { maxOutputLength: LARGEST }).catch(
          () => {
            throw new UpdateFailed('refused');
          }
        );
        must(bytes.length === size && sha256(bytes) === hash);
        const target = join(folder, hash);
        const file = await open(`${target}.new`, 'w', 0o600);
        try {
          await file.writeFile(bytes);
        } finally {
          await file.close();
        }
        await rename(`${target}.new`, target);
        done += size;
        job.progress?.({ done, total });
      } catch (error) {
        failed.abort();
        throw error;
      }
    }
  };
  const ends = await Promise.allSettled(
    Array.from({ length: AT_ONCE }, worker)
  );
  // The others were only called off, so the real reason counts.
  const reasons = ends.flatMap((end) =>
    end.status === 'rejected' ? [end.reason] : []
  );
  if (reasons.length === 0) return;
  check();
  throw (
    reasons.find(
      (one) => !(one instanceof UpdateFailed) || one.why !== 'offline'
    ) ?? reasons[0]
  );
}

/** One file from its pieces, each compared again right before it is written. */
async function write(
  target: string,
  entry: Extract<Entry, { is: 'file' }>,
  from: { installed: string; pieces: string; index: Index },
  check: () => void
): Promise<void> {
  const { places, files } = from.index;
  const order = inOrder(entry.pieces.map(([hash]) => hash));
  // The same file as before takes no space this way. macOS compares its content
  // with the signature afterwards, like that of every other file.
  if (entry.pieces.length > 0 && files.get(entry.path) === order) {
    await copyFile(
      join(from.installed, entry.path),
      target,
      constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE
    );
  } else {
    const opened = new Map<string, FileHandle>();
    const file = await open(target, 'wx', 0o600);
    try {
      for (const [hash, size] of entry.pieces) {
        check();
        const place = places.get(hash);
        const path = place
          ? join(from.installed, place.path)
          : join(from.pieces, hash);
        let source = opened.get(path);
        if (!source) {
          source = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
          if (place) opened.set(path, source);
        }
        try {
          const bytes = Buffer.alloc(size);
          const { bytesRead } = await source.read(
            bytes,
            0,
            size,
            place?.at ?? 0
          );
          must(bytesRead === size && sha256(bytes) === hash);
          await file.writeFile(bytes);
        } finally {
          if (!place) await source.close();
        }
      }
    } finally {
      await file.close();
      for (const one of opened.values()) await one.close();
    }
  }
  await chmod(target, entry.runs ? 0o755 : 0o644);
  // On the disk itself before the exchange, so a power loss can't empty it.
  flush(target);
}

async function build(
  app: string,
  list: FileList,
  from: Parameters<typeof write>[2],
  check: () => void
): Promise<void> {
  await mkdir(app, { mode: 0o755 });
  for (const entry of list.entries) {
    check();
    const target = join(app, entry.path);
    if (entry.is === 'folder') await mkdir(target, { mode: 0o755 });
    else if (entry.is === 'link') await symlink(entry.to, target);
    else await write(target, entry, from, check);
  }
  const folders = list.entries.filter(({ is }) => is === 'folder');
  for (const { path } of folders.reverse()) flush(join(app, path));
  flush(app);
}

/**
 * Loads the offered build and sets it aside, whole and verified. Until then
 * nothing of it has the name of a finished one. The app that runs is only read.
 * Only one may run at a time: each clears away what a broken-off one has left.
 */
export async function receive(job: Job): Promise<string> {
  const { root, offer, store, signal } = job;
  const now = job.now ?? Date.now;
  const check = () => {
    signal.throwIfAborted();
    if (now() >= offer.expires) throw new OfferOver(offer.expires);
  };
  check();
  own(root);
  const slot = slotOf(root, offer);
  if (isThere(slot)) {
    own(slot);
    await job.assess(join(slot, job.name), offer);
    check();
    return slot;
  }
  for (const name of await readdir(root))
    if (name.startsWith('.build-'))
      await rm(join(root, name), { recursive: true, force: true });
  let temp: string | undefined;
  try {
    const list = await readList(
      await store.list(offer.list.sha256, signal),
      offer
    );
    const index = await indexOf(job.installed, check);
    const missing = new Map<string, number>();
    let size = 0;
    for (const entry of list.entries) {
      if (entry.is !== 'file') continue;
      for (const [hash, length] of entry.pieces) {
        size += length;
        if (!index.places.has(hash)) missing.set(hash, length);
      }
    }
    const loaded = [...missing.values()].reduce((sum, one) => sum + one, 0);
    must((await (job.free ?? freeIn)(root)) > size + loaded + SPARE, 'space');
    const pieces = join(root, 'pieces');
    makeFolder(pieces);
    own(pieces);
    // What another build has left here is of no use any more.
    for (const name of await readdir(pieces))
      if (!isHash(name) || !missing.has(name))
        await rm(join(pieces, name), { force: true });
    await load(job, pieces, missing, check);
    temp = await mkdtemp(join(root, '.build-'));
    const app = join(temp, job.name);
    await build(app, list, { ...job, pieces, index }, check);
    await job.assess(app, offer);
    check();
    flush(temp);
    await rename(temp, slot);
    temp = undefined;
    flush(root);
    await rm(pieces, { recursive: true, force: true });
    return slot;
  } catch (error) {
    // A piece that turned out wrong must not stop the next attempt too.
    if (error instanceof UpdateFailed && error.why === 'refused')
      await rm(join(root, 'pieces'), { recursive: true, force: true });
    throw isFull(error) ? new UpdateFailed('space') : error;
  } finally {
    if (temp) await rm(temp, { recursive: true, force: true });
  }
}
