import { join } from 'node:path';
import { isThere, writeWhole } from '../this-mac/disk.ts';
import { isUpdate, must, type Offer, OfferOver } from './offer.ts';
import { ATTEMPTED, slotOf } from './receive.ts';

const MINUTE = 60_000;
const FIRST_WAIT = 15 * MINUTE;
const LONGEST_WAIT = 24 * 60 * MINUTE;

/**
 * How long to wait after so many refusals in a row. A store that gives out
 * something wrong would otherwise be asked for the same again and again.
 */
export const waitAfter = (refusals: number): number =>
  refusals < 1
    ? 0
    : Math.min(FIRST_WAIT * 2 ** Math.min(refusals - 1, 20), LONGEST_WAIT);

type Look = {
  root: string;
  name: string;
  offer: Offer;
  /** The file with the time of the newest offer that this Mac has seen. */
  seen: string;
  /** The build that runs now. */
  installed: unknown;
  assess(app: string, offer: Offer): Promise<void>;
  now?(): number;
};

/**
 * Right before an exchange. Hours may have passed since the build was set aside,
 * so its offer may have ended or been replaced, and its files may have changed.
 * The result is the folder of the build, which is marked as tried from now on.
 * The mark is on the disk before this returns: without it, the next start would
 * take the folder for an unused build and delete the last app with it.
 */
export async function lastLook(look: Look, record: object): Promise<string> {
  const { root, name, offer, seen, installed, now = Date.now } = look;
  const slot = slotOf(root, offer);
  const mark = join(slot, ATTEMPTED);
  const check = () => {
    if (now() >= offer.expires) throw new OfferOver(offer.expires);
    must(isUpdate(offer, seen, installed));
    must(!isThere(mark));
  };
  check();
  await look.assess(join(slot, name), offer);
  // Reading every file takes a while.
  check();
  writeWhole(mark, JSON.stringify(record));
  return slot;
}
