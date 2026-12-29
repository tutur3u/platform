/**
 * Reads and writes the formats in which the Flutter app keeps its sign-in and
 * launch preference on Android. Used to give a test installation a made-up
 * session that the app itself can read.
 */
import { execFileSync } from 'node:child_process';
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  randomUUID,
} from 'node:crypto';

// Public constant DEFAULT_KEY_PREFIX in flutter_secure_storage's FlutterSecureStorageConfig.java, not a secret.
const VALUE_PREFIX = 'VGhpcyBpcyB0aGUgcHJlZml4IGZvciBhIHNlY3VyZSBzdG9yYWdlCg_';
// Public constant SHARED_PREFERENCES_KEY in its StorageCipherImplementationGCM.java, not a secret.
export const CIPHER_ENTRY =
  'AESVGhpcyBpcyB0aGUga2V5IGZvciBhIHNlY3VyZSBzdG9yYWdlIEFFUyBLZXkK';
export const SESSION_KEY = 'SUPABASE_PERSIST_SESSION_KEY';
/** Encrypts the stores of a signed-in person. */
export const CACHE_KEY = 'offline-cache-hive-key-v1';

const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (text) =>
  text
    .replace(/&#(\d+);/gu, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&(amp|lt|gt|quot|apos);/gu, (_, name) => XML_ENTITIES[name]);
const escapeXml = (text) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\n', '&#10;');

/** String entries of an Android shared preferences file. */
export function readStringPrefs(xml) {
  const entry = /<string name="([^"]*)">([^<]*)<\/string>/gu;
  return Object.fromEntries(
    [...xml.matchAll(entry)].map(([, name, value]) => [
      unescapeXml(name),
      unescapeXml(value),
    ])
  );
}

export function writeStringPrefs(entries) {
  const lines = Object.entries(entries).map(
    ([name, value]) =>
      `    <string name="${escapeXml(name)}">${escapeXml(value)}</string>\n`
  );
  return `<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n${lines.join('')}</map>\n`;
}

/** Encrypts a value the way the plugin does: IV, ciphertext, tag. */
export function sealValue(key, value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-128-gcm', key, iv);
  return Buffer.concat([
    iv,
    cipher.update(value, 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString('base64');
}

export function openValue(key, sealed) {
  const bytes = Buffer.from(sealed, 'base64');
  const decipher = createDecipheriv(
    'aes-128-gcm',
    key,
    bytes.subarray(0, 12)
  ).setAuthTag(bytes.subarray(-16));
  return decipher
    .update(bytes.subarray(12, -16), null, 'utf8')
    .concat(decipher.final('utf8'));
}

export const secureEntryName = (name) => VALUE_PREFIX + name;

/** Reads one secure value, or null when it is not stored. */
export function readSecureValue(xml, key, name) {
  const sealed = readStringPrefs(xml)[secureEntryName(name)];
  return sealed === undefined ? null : openValue(key, sealed);
}

/**
 * Wraps the storage key for the RSA key in the device keystore. The plugin
 * uses OAEP with SHA-256 and MGF1 with SHA-1.
 */
export function wrapStorageKey(key, publicKeyFile) {
  const options = [
    'rsa_padding_mode:oaep',
    'rsa_oaep_md:sha256',
    'rsa_mgf1_md:sha1',
  ].flatMap((option) => ['-pkeyopt', option]);
  return execFileSync(
    'openssl',
    ['pkeyutl', '-encrypt', '-pubin', '-inkey', publicKeyFile, ...options],
    { input: key }
  ).toString('base64');
}

/** A session for a person who does not exist, signed with a random secret. */
export function madeUpSession({
  now = Date.now(),
  person: id = randomUUID(),
} = {}) {
  const issued = Math.floor(now / 1000);
  const expires = issued + 30 * 24 * 60 * 60;
  const email = 'upgrade-test@example.invalid';
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = [
    encode({ alg: 'HS256', typ: 'JWT' }),
    encode({
      aud: 'authenticated',
      role: 'authenticated',
      aal: 'aal1',
      session_id: randomUUID(),
      sub: id,
      email,
      iat: issued,
      exp: expires,
    }),
  ].join('.');
  const signature = createHmac('sha256', randomBytes(32))
    .update(body)
    .digest('base64url');
  const created = new Date(now).toISOString();
  return JSON.stringify({
    access_token: `${body}.${signature}`,
    token_type: 'bearer',
    expires_in: expires - issued,
    expires_at: expires,
    refresh_token: randomBytes(12).toString('base64url'),
    user: {
      id,
      aud: 'authenticated',
      role: 'authenticated',
      email,
      app_metadata: { provider: 'email', providers: ['email'] },
      user_metadata: {},
      created_at: created,
      updated_at: created,
    },
  });
}

function varint(value) {
  const bytes = [];
  let rest = value;
  while (rest > 0x7f) {
    bytes.push((rest & 0x7f) | 0x80);
    rest >>>= 7;
  }
  return Buffer.from([...bytes, rest]);
}

function readField(buffer, offset, expectedTag) {
  if (buffer[offset] !== expectedTag) {
    throw new Error(`Unexpected preference data at byte ${offset}.`);
  }
  let position = offset + 1;
  let length = 0;
  for (let shift = 0; ; shift += 7) {
    const byte = buffer[position++];
    if (byte === undefined || shift > 21) {
      throw new Error('Unreadable preference data.');
    }
    length |= (byte & 0x7f) << shift;
    if (byte < 0x80) break;
  }
  const end = position + length;
  if (end > buffer.length) throw new Error('Preference data is cut short.');
  return { value: buffer.subarray(position, end), end };
}

const field = (tag, value) =>
  Buffer.concat([Buffer.from([tag]), varint(value.length), value]);
const STRING_VALUE = 0x2a;

/** DataStore preferences: a protobuf map from name to a typed value. */
function readDataStore(buffer) {
  const entries = new Map();
  for (let offset = 0; offset < buffer.length;) {
    const entry = readField(buffer, offset, 0x0a);
    const name = readField(entry.value, 0, 0x0a);
    const value = readField(entry.value, name.end, 0x12);
    entries.set(name.value.toString('utf8'), value.value);
    offset = entry.end;
  }
  return entries;
}

export function readDataStoreString(buffer, name) {
  const value = readDataStore(buffer).get(name);
  return value === undefined
    ? null
    : readField(value, 0, STRING_VALUE).value.toString('utf8');
}

/** Returns the store with one string set, or removed when `text` is null. */
export function setDataStoreString(buffer, name, text) {
  const entries = readDataStore(buffer);
  if (text === null) entries.delete(name);
  else entries.set(name, field(STRING_VALUE, Buffer.from(text)));
  return Buffer.concat(
    [...entries].map(([key, value]) =>
      field(
        0x0a,
        Buffer.concat([field(0x0a, Buffer.from(key)), field(0x12, value)])
      )
    )
  );
}
