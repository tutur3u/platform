import { createPublicKey, verify } from 'node:crypto';
import type { Channel, UpdateFault } from '../../shared/updates.ts';
import { readWithin, isThere, writeWhole } from '../this-mac/disk.ts';

/**
 * What one channel accepts. It is fixed in the signed app, and never comes from
 * the store, a settings file, the command line or the environment.
 */
export type Rule = {
  channel: Channel;
  app: string;
  arch: 'arm64' | 'x64';
  /**
   * The public half of the key that signs the offers of this channel. Two only
   * while one key takes the place of another, so that no Mac is left behind.
   */
  offerKeys: readonly string[];
  /** What macOS has to find in the signature of the app itself. */
  requirement: string;
  /** An offer that says it lives longer is not one of ours. */
  longestMs: number;
};

export type Offer = {
  schema: 1;
  channel: Channel;
  app: string;
  target: string;
  /** The commit it was built from. */
  source: string;
  build: string;
  /** An installed build below this one can't take the step. */
  minimumBuild: string;
  issued: number;
  expires: number;
  /** The code hash of the finished app, and the checksum of its seal. */
  cdHash: string;
  seal: string;
  /** The packed list of files and pieces. */
  list: { sha256: string; size: number };
};

/** Why an update did not work. Only this word is shown and logged. */
export class UpdateFailed extends Error {
  readonly why: UpdateFault;
  constructor(why: UpdateFault) {
    super(`Update failed: ${why}`);
    this.why = why;
  }
}

/** Ours in every point, but its time is over, so it doesn't count any more. */
export class OfferOver extends Error {
  readonly endedAt: number;
  /** What it had offered. */
  readonly build: string;
  constructor({ expires, build }: Pick<Offer, 'expires' | 'build'>) {
    super('The offer has ended');
    this.endedAt = expires;
    this.build = build;
  }
}

export function must(ok: unknown, why: UpdateFault = 'refused'): asserts ok {
  if (!ok) throw new UpdateFailed(why);
}

export const SIGNATURE = 64;
export const OFFER_LIMIT = 4096;
export const LIST_LIMIT = 8 * 1024 * 1024;
/** Two Macs seldom have exactly the same time. */
const SKEW_MS = 10 * 60_000;
/** So that no other text signed with this key can pass for an offer. */
const PURPOSE = Buffer.from('tuturuuu update offer 1\n');
const FIELDS =
  'app build cdHash channel expires issued list minimumBuild schema seal source target';

export const signedText = (record: Buffer): Buffer =>
  Buffer.concat([PURPOSE, record]);

export const isHash = (value: unknown, length = 64): value is string =>
  typeof value === 'string' &&
  value.length === length &&
  /^[a-f0-9]+$/.test(value);
const isBuild = (value: unknown): value is string =>
  typeof value === 'string' && /^[1-9]\d{0,8}$/.test(value);
const isTime = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) > 0;
const has = (value: unknown, fields: string): value is object =>
  typeof value === 'object' &&
  value !== null &&
  Object.keys(value).sort().join(' ') === fields;

/** An Ed25519 public key as text, with nothing before or after it. */
const ONE_PUBLIC_KEY =
  /^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/]{59}=\n-----END PUBLIC KEY-----\n?$/;

/** Whether one of our own keys signed this. The file never says which one. */
function isOurs(record: Buffer, signature: Buffer, rule: Rule): boolean {
  const { offerKeys } = rule;
  must(Array.isArray(offerKeys));
  must(offerKeys.length === 1 || offerKeys.length === 2);
  const keys = offerKeys.map((text) => {
    // Node would also take a private key here, and that must never be in an app.
    must(typeof text === 'string' && ONE_PUBLIC_KEY.test(text));
    const key = createPublicKey(text);
    must(key.asymmetricKeyType === 'ed25519');
    return key;
  });
  // The same key twice means that a replacement was prepared wrongly.
  const [first, second] = keys;
  must(!second || !first?.equals(second));
  const text = signedText(record);
  return keys.some((key) => verify(null, text, key, signature));
}

/**
 * The offer in this file, if we signed it for exactly this app. The file is the
 * signature and then the record, so both always belong together.
 */
export function readOffer(file: Buffer, rule: Rule, now: number): Offer {
  must(file.length > SIGNATURE && file.length <= OFFER_LIMIT);
  const record = file.subarray(SIGNATURE);
  // Nothing of the record is read before this.
  must(isOurs(record, file.subarray(0, SIGNATURE), rule));
  let offer: Offer;
  try {
    offer = JSON.parse(record.toString('utf8'));
  } catch {
    throw new UpdateFailed('refused');
  }
  must(has(offer, FIELDS) && has(offer.list, 'sha256 size'));
  must(record.equals(Buffer.from(JSON.stringify(offer))));
  must(
    offer.schema === 1 &&
      offer.channel === rule.channel &&
      offer.app === rule.app &&
      offer.target === `darwin-${rule.arch}`
  );
  must(
    isBuild(offer.build) &&
      isBuild(offer.minimumBuild) &&
      Number(offer.minimumBuild) < Number(offer.build) &&
      isHash(offer.source, 40) &&
      isHash(offer.cdHash, 40) &&
      isHash(offer.seal) &&
      isHash(offer.list.sha256) &&
      isTime(offer.list.size) &&
      offer.list.size <= LIST_LIMIT
  );
  must(
    isTime(offer.issued) &&
      isTime(offer.expires) &&
      offer.issued <= now + SKEW_MS &&
      offer.issued < offer.expires &&
      offer.expires - offer.issued <= rule.longestMs
  );
  // Last of all: anything else that is wrong is never called over.
  if (offer.expires <= now) throw new OfferOver(offer);
  return offer;
}

/** False: this build or a newer one runs already. */
function isNewer(offer: Offer, installed: unknown): boolean {
  must(isBuild(installed), 'unknown');
  if (Number(offer.build) <= Number(installed)) return false;
  must(Number(installed) >= Number(offer.minimumBuild));
  return true;
}

/**
 * An offer replaces every earlier one that this Mac has seen. A store that hides
 * the newer one can still show the earlier one until that ends. Nothing signed
 * can prevent this, so no offer lives long.
 */
function notReplaced(path: string, offer: Offer, save = writeWhole): void {
  let last = 0;
  if (isThere(path)) {
    const text = readWithin(path, 32)?.toString('utf8') ?? '';
    // Something else in its place must not open the way for an older offer.
    must(/^[1-9]\d{0,15}$/.test(text), 'unknown');
    last = Number(text);
  }
  must(offer.issued >= last);
  if (offer.issued > last) save(path, String(offer.issued));
}

/**
 * Whether this offer is an update for the installed build. A withdrawal offers a
 * build that is there already, so it is remembered before the builds are compared.
 */
export function isUpdate(
  offer: Offer,
  seen: string,
  installed: unknown
): boolean {
  notReplaced(seen, offer);
  return isNewer(offer, installed);
}
