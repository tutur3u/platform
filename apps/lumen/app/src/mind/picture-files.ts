import { extname, join } from 'node:path';
import { prepareReader, readerFailed, readerIsReady } from '../data/picture-run';
import { LATE, pageReader, pictureReader, pictureWords, UNREADY } from '../data/picture-words';
import { extractDocument, inTurn, MEDIA_MIME, type ReadResult } from '../data/text-extract';
import type { Store } from '../db/store';
import { LIMITS } from '../domain/fields';
import type { FoundFile } from './files';
import { cloud } from './in-cloud';
import { type FileRow, MARK_AGAIN, readsAgain, type SameSize } from './moved-files';

/** The person wants no pictures read from this folder. */
export const PICTURES_OFF = 'data_pictures_off';

export const isPicture = (path: string) => Boolean(MEDIA_MIME[extname(path).slice(1).toLowerCase()]?.startsWith('image/'));
const isPdf = (path: string) => extname(path).toLowerCase() === '.pdf';
/** Whether a file is a picture whose words something on this computer can read. */
export const readablePicture = (path: string) => isPicture(path) && Boolean(pictureReader());

/** Why a picture, sound or film is not opened now, or null for a picture that can be read. */
export function notSeen(path: string, on: boolean): ['skipped' | 'failed', string] | null {
  if (!readablePicture(path)) return ['skipped', 'data_media_needs_setup'];
  if (!on) return ['skipped', PICTURES_OFF];
  return readerFailed() ? ['failed', UNREADY] : null;
}

/** A picture that stays closed for the reason it had, or for the switch where an earlier Lumen had no reader. It is not counted once more. */
export const stillClosed = (before: string | null | undefined, now: string) => (now === UNREADY && before === UNREADY) || (now === PICTURES_OFF && before === 'data_media_needs_setup');

/** The pictures of a look, which are read last. One that could be a file of the same size waits with it, for they are compared. */
export function picturesOf(order: readonly FoundFile[], groups: ReadonlyMap<number, SameSize>) {
  const together = new Set([...groups.values()].flatMap(({ added }) => added.some(({ path }) => readablePicture(path)) ? added.map(({ path }) => path) : []));
  return order.filter(({ path }) => readablePicture(path) || together.has(path));
}

const setting = (id: string) => `mind.pictures.${id}`;
/**
 * Whether the words in the pictures of a folder are read. Only a yes that was given for this folder counts, so one that was
 * connected before Lumen could read pictures keeps them closed until its switch is on. A yes to a model that reads in the
 * background was given before too, and is none for old pictures. Files that a person adds one by one were chosen by them.
 */
export function readsPictures(store: Store, id: string) {
  const said = store.getSetting(setting(id));
  return said === null ? Boolean(store.db.query("SELECT 1 FROM mind_sources WHERE id = ? AND kind = 'upload'").get(id)) : said === 'on';
}
/** The same for the file that a record was made from, wherever it is opened. One that came from no folder was chosen by the person. */
export const seesRecord = (store: Store, record: string) => (store.db.query('SELECT source_id AS id FROM mind_files WHERE record_id = ?').all(record) as { id: string }[]).every(({ id }) => readsPictures(store, id));
/** What the page of a folder says about its switch. Nothing where no program here reads pictures. */
export const pictureSwitch = (store: Store, id: string) => pictureReader() ? { pictures: readsPictures(store, id) } : {};
export const forgetPictures = (store: Store, id: string) => store.setSetting(setting(id), null);
export function setPictures(store: Store, id: string, on: boolean) {
  if (readsPictures(store, id) === on) return;
  store.setSetting(setting(id), on ? 'on' : 'off');
  if (on) pdfsAgain(store, id);
}
/** Nothing tells which PDFs have pages that were left out, so each is looked at once more. What a person wrote stays. */
const pdfsAgain = (store: Store, id: string) => store.db.query(`UPDATE mind_files SET ${MARK_AGAIN} WHERE source_id = ? AND state = 'done' AND lower(path) LIKE '%.pdf'`).run(id);

/** Such a PDF was read before. When macOS would have to fetch it from iCloud, it keeps its text and waits until it is on this Mac. */
export const waitsInCloud = (folder: string, row: FileRow | undefined, { path }: FoundFile) => row?.state === 'done' && readsAgain(row.mtime) && isPdf(path) && cloud.only(join(folder, path));

const LEFT_OUT = 'mind.pictures.left';
/** The reader did not start, and a PDF was taken in without its scanned pages. */
export const pagesLeftOut = (store: Store) => store.setSetting(LEFT_OUT, '1');
/** Once the reader works again, such PDFs are looked at again by themselves. */
export function pagesNow(store: Store) {
  if (!store.getSetting(LEFT_OUT)) return;
  if (!readerIsReady()) return void prepareReader().catch(() => {});
  store.db.transaction(() => {
    for (const { id } of store.db.query("SELECT id FROM mind_sources WHERE kind != 'upload'").all() as { id: string }[]) if (readsPictures(store, id)) pdfsAgain(store, id);
    store.setSetting(LEFT_OUT, null);
  }).immediate();
}

/** Files an earlier look passed over only because nothing here could see what is in a picture, or because there was no time. */
export function readsNow({ reason, path }: { reason: string | null; path: string }, on: boolean) {
  if (reason === LATE) return true;
  if (reason === UNREADY) return !on || !readerFailed();
  if (reason === 'data_media_needs_setup') return readablePicture(path);
  return on && (reason === PICTURES_OFF || reason === 'data_empty_text') && (readablePicture(path) || (isPdf(path) && pageReader()));
}

/** A PDF with pages that only a program that sees pictures can read. It waits until every text was read. */
export class SeenLater extends Error {}

/** The text of a file, whether it is written in it or can only be seen. With `later`, seeing waits. */
export async function fileText(path: string, mime: string, bytes: Buffer, { locale, on, later }: { locale?: string; on: boolean; later: boolean }, signal?: AbortSignal): Promise<ReadResult> {
  if (isPicture(path)) return { text: await inTurn(() => pictureWords(bytes, locale, signal), signal) ?? '', looked: true };
  const read = await extractDocument(bytes, mime, signal, undefined, { locale, see: on && !later, noteLimit: LIMITS.longtext });
  if (read.unseen && on) throw new SeenLater();
  return read;
}
