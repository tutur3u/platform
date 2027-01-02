// Turns a finished, signed app into the files of an update store: packed pieces
// named by their checksum, and one list of them. Nothing here signs or proves
// anything. Only the signed offer, made by offer.mjs, names a list.
import { constants, rmSync } from 'node:fs';
import {
  link,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import {
  brotliCompress,
  brotliDecompressSync,
  constants as zlib,
} from 'node:zlib';
import {
  checkList,
  readList,
} from '../../apps/desktop/app/src/main/update-core/list.ts';
import {
  LIST_LIMIT,
  must,
  OFFER_LIMIT,
  SIGNATURE,
} from '../../apps/desktop/app/src/main/update-core/offer.ts';
import {
  piecesOf,
  sha256,
} from '../../apps/desktop/app/src/main/update-core/pieces.ts';

const press = promisify(brotliCompress);
const pack = (bytes) =>
  press(bytes, {
    params: {
      [zlib.BROTLI_PARAM_QUALITY]: 9,
      [zlib.BROTLI_PARAM_SIZE_HINT]: bytes.length,
    },
  });

/** Whole or not there, and never over another file. */
async function put(folder, name, bytes) {
  const target = join(folder, name);
  const fresh = join(folder, `.${name}.${process.pid}`);
  await writeFile(fresh, bytes, { mode: 0o644, flag: 'wx' });
  try {
    await link(fresh, target);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  } finally {
    await rm(fresh, { force: true });
  }
}

export async function prepareStore(store) {
  for (const folder of [store, join(store, 'pieces'), join(store, 'lists')])
    await mkdir(folder, { recursive: true, mode: 0o755 });
}

const runs = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
};

/**
 * Until this program ends, no other one may change the store. Otherwise the
 * daily repetition could put an offer back that a person has just replaced.
 */
export async function alone(store) {
  await prepareStore(store);
  const path = join(store, '.busy');
  const claim = () =>
    writeFile(path, String(process.pid), { mode: 0o600, flag: 'wx' });
  try {
    await claim();
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const other = Number(await readFile(path, 'utf8'));
    if (!Number.isSafeInteger(other) || other < 1 || runs(other))
      throw new Error(`Another program uses this store: ${path}`);
    // What a program left behind that a power cut has ended.
    await rm(path);
    await claim();
    // Another one may have found the same file, and removed this one's instead.
    await delay(500);
    if ((await readFile(path, 'utf8')) !== String(process.pid))
      throw new Error(`Another program uses this store: ${path}`);
  }
  process.once('exit', () => rmSync(path, { force: true }));
}

/** Adds the pieces and the list of this app. The offer is not touched. */
export async function publish(app, store) {
  await prepareStore(store);
  const pieces = join(store, 'pieces');
  const known = new Set(await readdir(pieces));
  const entries = [];
  const added = { pieces: 0, bytes: 0 };
  const walk = async (folder) => {
    for (const name of (await readdir(join(app, folder))).sort()) {
      const path = folder ? `${folder}/${name}` : name;
      const from = join(app, path);
      const info = await lstat(from);
      if (info.isDirectory()) {
        entries.push({ path, is: 'folder' });
        await walk(path);
      } else if (info.isSymbolicLink())
        entries.push({ path, is: 'link', to: await readlink(from) });
      else if (info.isFile()) {
        const one = {
          path,
          is: 'file',
          runs: (info.mode & 0o100) !== 0,
          pieces: [],
        };
        const file = await open(
          from,
          constants.O_RDONLY | constants.O_NOFOLLOW
        );
        try {
          for await (const { bytes } of piecesOf(file)) {
            const hash = sha256(bytes);
            one.pieces.push([hash, bytes.length]);
            if (known.has(hash)) continue;
            known.add(hash);
            const packed = await pack(bytes);
            await put(pieces, hash, packed);
            added.pieces += 1;
            added.bytes += packed.length;
          }
        } finally {
          await file.close();
        }
        entries.push(one);
      } else throw new Error(`Neither file, folder nor link: ${path}`);
    }
  };
  await walk('');
  const list = checkList({ schema: 1, entries });
  const packed = await pack(Buffer.from(JSON.stringify(list)));
  must(packed.length <= LIST_LIMIT, 'space');
  const named = { sha256: sha256(packed), size: packed.length };
  await put(join(store, 'lists'), named.sha256, packed);
  // `clean` keeps the lists that were published last.
  const now = new Date();
  await utimes(join(store, 'lists', named.sha256), now, now);
  return { list: named, added };
}

/** Reads back each piece that a list names, as the app would. */
export async function verifyStore(store, named) {
  const packed = await readFile(join(store, 'lists', named.sha256));
  const list = await readList(packed, { list: named });
  const seen = new Set();
  for (const entry of list.entries)
    if (entry.is === 'file')
      for (const [hash, size] of entry.pieces) {
        if (seen.has(hash)) continue;
        seen.add(hash);
        const bytes = brotliDecompressSync(
          await readFile(join(store, 'pieces', hash)),
          { maxOutputLength: size }
        );
        must(bytes.length === size && sha256(bytes) === hash);
      }
  return seen.size;
}

/** Last of all, in one step: from now on the store offers this. */
export async function offerNow(store, file) {
  must(file.length > SIGNATURE && file.length <= OFFER_LIMIT);
  const fresh = join(store, `.offer.${process.pid}`);
  await writeFile(fresh, file, { mode: 0o644, flag: 'wx' });
  await rename(fresh, join(store, 'offer'));
}

/** The list that the offer in this store names. Null: it offers nothing. */
async function listOfOffer(store) {
  const file = await readFile(join(store, 'offer')).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  // Nobody trusts it here. It only keeps something from being deleted.
  return file && JSON.parse(file.subarray(SIGNATURE).toString()).list.sha256;
}

/** The newest versions that a store keeps, and the most it may take. */
const VERSIONS = 3;
const MOST_BYTES = 2 * 1024 ** 3;

/**
 * Before each new offer: deletes the oldest versions and throws if the store is
 * still too large. The offer then stays as it was.
 */
export async function makeRoom(store, most = MOST_BYTES) {
  const removed = await clean(store, VERSIONS);
  let bytes = 0;
  for (const folder of ['pieces', 'lists'])
    for (const name of await readdir(join(store, folder)))
      bytes += (await lstat(join(store, folder, name))).size;
  must(bytes <= most, 'space');
  return { removed, bytes };
}

/**
 * Deletes what only older lists name. `keep` lists stay, so an app that is
 * loading the last build can finish. What is offered now always stays, however
 * many builds were packed since and never offered.
 */
export async function clean(store, keep = VERSIONS) {
  if (!Number.isSafeInteger(keep) || keep < 2)
    throw new Error('Keep at least two lists');
  const folder = join(store, 'lists');
  const names = (await readdir(folder)).filter((name) =>
    /^[a-f0-9]{64}$/.test(name)
  );
  const lists = await Promise.all(
    names.map(async (name) => ({
      name,
      at: (await lstat(join(folder, name))).mtimeMs,
    }))
  );
  lists.sort((a, b) => b.at - a.at || (a.name < b.name ? 1 : -1));
  const offered = await listOfOffer(store);
  const stays = ({ name }, at) => at < keep || name === offered;
  const used = new Set();
  for (const { name } of lists.filter(stays)) {
    const packed = await readFile(join(folder, name));
    const list = await readList(packed, {
      list: { sha256: name, size: packed.length },
    });
    for (const entry of list.entries)
      if (entry.is === 'file')
        for (const [hash] of entry.pieces) used.add(hash);
  }
  for (const { name } of lists.filter((one, at) => !stays(one, at)))
    await rm(join(folder, name));
  let removed = 0;
  for (const name of await readdir(join(store, 'pieces')))
    if (/^[a-f0-9]{64}$/.test(name) && !used.has(name)) {
      await rm(join(store, 'pieces', name));
      removed += 1;
    }
  return removed;
}
