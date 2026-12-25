import { execFileSync } from 'node:child_process';
import {
  constants,
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
} from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  rename,
  rm,
} from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { digest, RELEASE_FILES, readRelease } from './release-files.mjs';

// Everyone can download what a run stores, so the signed files stay closed until
// their version is published. Each time, a new key encrypts them with
// AES-256-GCM. Only the private half of PUBLIC_KEY, which GitHub never gets, can
// open that key.
//
// A sealed file holds, in this order: MAGIC, two bytes with the length of the
// sealed key, the sealed key, the nonce, the encrypted archive and its tag. The
// tag also covers all before the archive, the version and the commit.
//
// Anyone can seal something with a public key. That the files are those of the
// run is shown by the digest that GitHub reports for SHA256SUMS.
export const PUBLIC_KEY = new URL('release-files.pem', import.meta.url);
export const SEALED = 'lumen-release.sealed';
const NAMES = ['SHA256SUMS', ...RELEASE_FILES];
const MAGIC = Buffer.from('lumen sealed release 1\n');
const CIPHER = 'aes-256-gcm';
const [NONCE, TAG, SMALLEST_KEY] = [12, 16, 3072];
const OAEP = {
  padding: constants.RSA_PKCS1_OAEP_PADDING,
  oaepHash: 'sha256',
};

function strong(key) {
  if (
    key.asymmetricKeyType !== 'rsa' ||
    key.asymmetricKeyDetails.modulusLength < SMALLEST_KEY
  )
    throw new Error(`Expected an RSA key of at least ${SMALLEST_KEY} bits`);
  return key;
}

/** The public key in a file. A private key is refused, not turned into one. */
export async function readPublicKey(file = PUBLIC_KEY) {
  const text = await readFile(file, 'utf8');
  if (
    !/^-----BEGIN PUBLIC KEY-----\n[^-]+-----END PUBLIC KEY-----\n$/u.test(text)
  )
    throw new Error('Expected one public key and nothing else');
  return strong(createPublicKey(text));
}

/** What the tag covers: the start of the file, and which release it is. */
function covered(head, { version, commit }) {
  if (!/^\d+\.\d+\.\d+$/u.test(version ?? ''))
    throw new Error('Pass the version');
  if (!/^[0-9a-f]{40}$/u.test(commit ?? ''))
    throw new Error('Pass the full SHA of the commit');
  return Buffer.concat([head, Buffer.from(`${version}\n${commit}\n`)]);
}

const tar = (...args) =>
  execFileSync('tar', args, {
    encoding: 'utf8',
    // Without it, a Mac adds files of its own to the archive.
    env: { ...process.env, COPYFILE_DISABLE: '1' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });

/** Runs `work` with a private folder beside `output`, and always removes it. */
async function beside(output, work) {
  if (existsSync(output)) throw new Error('The output exists already');
  const temp = await mkdtemp(join(dirname(resolve(output)), '.lumen-seal-'));
  try {
    return await work(temp);
  } finally {
    await rm(temp, { recursive: true });
  }
}

/** Encrypts one archive for the holder of the private key. */
export async function encrypt(archive, output, key, release) {
  const secret = randomBytes(32);
  const nonce = randomBytes(NONCE);
  const sealedKey = publicEncrypt({ key, ...OAEP }, secret);
  const length = Buffer.alloc(2);
  length.writeUInt16BE(sealedKey.length);
  const head = Buffer.concat([MAGIC, length, sealedKey, nonce]);
  const cipher = createCipheriv(CIPHER, secret, nonce, {
    authTagLength: TAG,
  }).setAAD(covered(head, release));
  await pipeline(
    async function* () {
      yield head;
      for await (const chunk of createReadStream(archive))
        yield cipher.update(chunk);
      yield Buffer.concat([cipher.final(), cipher.getAuthTag()]);
    },
    createWriteStream(output, { flags: 'wx', mode: 0o600 })
  );
}

/**
 * Seals a complete set of release files. The new folder `output` holds only the
 * sealed file, and appears only when that is whole.
 */
export async function seal(folder, commit, output, publicKey = PUBLIC_KEY) {
  const key = await readPublicKey(publicKey);
  const version = await readRelease(folder);
  await beside(output, async (temp) => {
    const archive = join(temp, 'archive');
    tar('-cf', archive, '-C', folder, ...NAMES);
    const store = join(temp, 'store');
    await mkdir(store, { mode: 0o700 });
    await encrypt(archive, join(store, SEALED), key, { version, commit });
    if ((await readdir(store)).join() !== SEALED)
      throw new Error('Something else lies beside the sealed file');
    await rename(store, output);
  });
  return version;
}

async function readHead(file) {
  const refuse = () => {
    throw new Error('Not a sealed release');
  };
  const handle = await open(file);
  try {
    const { size } = await handle.stat();
    const read = async (length, position) => {
      const { buffer, bytesRead } = await handle.read(
        Buffer.alloc(length),
        0,
        length,
        position
      );
      return bytesRead === length ? buffer : refuse();
    };
    const start = await read(MAGIC.length + 2, 0);
    if (!start.subarray(0, MAGIC.length).equals(MAGIC)) refuse();
    const length = start.readUInt16BE(MAGIC.length);
    const head = await read(start.length + length + NONCE, 0);
    const end = size - TAG;
    if (end <= head.length) refuse();
    return {
      head,
      sealedKey: head.subarray(start.length, start.length + length),
      nonce: head.subarray(start.length + length),
      tag: await read(TAG, end),
      end,
    };
  } finally {
    await handle.close();
  }
}

/** Decrypts to `archive`, after reading all of the file once to check it. */
async function decrypt(file, archive, key, release) {
  const { head, sealedKey, nonce, tag, end } = await readHead(file);
  const aad = covered(head, release);
  try {
    const secret = privateDecrypt({ key, ...OAEP }, sealedKey);
    const pass = (write) =>
      pipeline(
        createReadStream(file, { start: head.length, end: end - 1 }),
        createDecipheriv(CIPHER, secret, nonce, { authTagLength: TAG })
          .setAAD(aad)
          .setAuthTag(tag),
        write
      );
    await pass(new Writable({ write: (_chunk, _encoding, done) => done() }));
    await pass(createWriteStream(archive, { flags: 'wx', mode: 0o600 }));
  } catch (cause) {
    throw new Error('Changed, or sealed for another key or release', { cause });
  }
}

/**
 * Opens a sealed file into the new folder `output`. `release` names the version,
 * the commit and `sums`, the digest that GitHub reports for the run's SHA256SUMS.
 */
export async function unseal(file, privateKeyFile, release, output) {
  if (!/^sha256:[0-9a-f]{64}$/u.test(release.sums ?? ''))
    throw new Error('Pass the digest of SHA256SUMS as GitHub reports it');
  const key = strong(createPrivateKey(await readFile(privateKeyFile)));
  return await beside(output, async (temp) => {
    const archive = join(temp, 'archive');
    await decrypt(file, archive, key, release);
    if (tar('-tf', archive) !== `${NAMES.join('\n')}\n`)
      throw new Error('Unexpected files in the archive');
    const files = join(temp, 'files');
    await mkdir(files, { mode: 0o700 });
    tar('-xf', archive, '-C', files);
    for (const name of NAMES) {
      const path = join(files, name);
      if (!(await lstat(path)).isFile())
        throw new Error(`${name} is not a regular file`);
      await chmod(path, 0o600);
    }
    if (`sha256:${await digest(join(files, 'SHA256SUMS'))}` !== release.sums)
      throw new Error('These are not the files of the run');
    if ((await readRelease(files)) !== release.version)
      throw new Error('The files are of another version');
    await rename(files, output);
    return release.version;
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const [name, ...values] = process.argv.slice(2);
  const commands = {
    seal: [3, (folder, commit, output) => seal(folder, commit, output)],
    open: [
      6,
      (file, key, version, commit, sums, output) =>
        unseal(file, key, { version, commit, sums }, output),
    ],
  };
  const [count, work] = Object.hasOwn(commands, name ?? '')
    ? commands[name]
    : [];
  if (values.length !== count || values.includes(''))
    throw new Error(
      'Usage: seal.mjs seal FOLDER COMMIT OUTPUT | open FILE PRIVATE_KEY VERSION COMMIT DIGEST OUTPUT'
    );
  console.log(`Lumen ${await work(...values)}: ${name} done`);
}
