import { createHash } from 'node:crypto';
import { extractDocument } from '../data/text-extract';
import { LumenError } from '../errors';
import { type FoundFile, listZip } from '../mind/files';
import { readablePicture } from '../mind/picture-files';
import { fileType } from '../mind/file-type';
import type { PackFiles } from './downloads';
import { samplePack } from './schema';
import { SAMPLE_ASSETS, SAMPLE_FORMAT, type SamplePack, sampleType, type SampleType } from './types';
import { wordsOf } from './words';

/** The files that came with Lumen, by their address. */
export type SampleFiles = () => Promise<Record<string, { body: string | Blob } | undefined>>;

const missing = () => new LumenError('sample_missing', 404);
/** A path that stays inside its zip, whoever unpacks it. */
export const inside = (path: string) => !/^[/~]|^[a-z]:|[\p{Cc}\\]/iu.test(path) && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');

/** How a file of a pack is read, by the same rule as any file that is added. Undefined for one that Lumen does not read. */
export function readAs(path: string) {
  const type = fileType(path);
  return type && type !== 'media' && type !== 'old' ? type : undefined;
}
/** Whether adding a file of a pack makes a record of it on this computer. */
const willRead = (path: string) => Boolean(readAs(path)) || readablePicture(path);
export const unreadIn = (pack: SamplePack) => (Object.keys(pack.files) as SampleType[]).filter((type) => !willRead(`file.${type}`));

/** The files of a pack, once its zip is exactly the one that was described. */
export function openPack(pack: SamplePack, zip: Buffer): FoundFile[] {
  if (zip.length !== pack.bytes || createHash('sha256').update(zip).digest('hex') !== pack.sha256) throw missing();
  const { files, truncated } = listZip(zip);
  const counts: Partial<Record<SampleType, number>> = {};
  for (const { path } of files) {
    const type = sampleType(path);
    if (!type || !inside(path)) throw missing();
    counts[type] = (counts[type] ?? 0) + 1;
  }
  const same = Object.entries(counts).every(([type, n]) => pack.files[type as SampleType] === n) && Object.keys(counts).length === Object.keys(pack.files).length;
  if (truncated || !same || files.reduce((sum, file) => sum + file.size, 0) !== pack.unpacked) throw missing();
  if (!pack.preview.every((path) => files.some((file) => file.path === path))) throw missing();
  return files;
}

/** Collections of made-up files that come with Lumen or are downloaded. One that is damaged or unknown is left out, and the others still work. */
export class Samples {
  private sound: Promise<SamplePack[]> | undefined;
  /** Those whose files came with Lumen. */
  private readonly carried = new Set<string>();

  constructor(private readonly files: SampleFiles = async () => ({}), private readonly downloaded?: PackFiles) {}

  private async bytes(name: string) {
    const file = (await this.files())[SAMPLE_ASSETS + name];
    if (!file) throw missing();
    return Buffer.from(await new Response(file.body).arrayBuffer());
  }

  /** Every pack there is. The list comes with the program, so looking once is enough. */
  list(): Promise<SamplePack[]> {
    return this.sound ??= this.look();
  }

  private async look() {
    const packs: SamplePack[] = [];
    let given: unknown;
    try {
      const manifest = JSON.parse((await this.bytes('manifest.json')).toString('utf8')) as { format?: unknown; packs?: unknown } | null;
      given = manifest?.format === SAMPLE_FORMAT ? manifest.packs : [];
    } catch { return packs; }
    for (const item of Array.isArray(given) ? given : []) {
      const { data: pack } = samplePack.safeParse(item);
      if (!pack || packs.some(({ id }) => id === pack.id)) continue;
      try {
        openPack(pack, await this.bytes(`${pack.id}.zip`));
        this.carried.add(pack.id);
      } catch { if (!pack.version || !this.downloaded) continue; }
      packs.push(pack);
    }
    return packs;
  }

  async find(id: string) {
    const pack = (await this.list()).find((item) => item.id === id);
    if (!pack) throw missing();
    return pack;
  }

  /** Whether its files are on this computer, and how they came. */
  async where(pack: SamplePack): Promise<'carried' | 'downloaded' | undefined> {
    return this.carried.has(pack.id) ? 'carried' : await this.downloaded?.here(pack) ? 'downloaded' : undefined;
  }

  async open(id: string) {
    const pack = await this.find(id);
    if (this.carried.has(id)) {
      const zip = await this.bytes(`${id}.zip`);
      return { pack, zip, files: openPack(pack, zip) };
    }
    const zip = await this.downloaded?.read(pack);
    if (!zip) throw new LumenError('sample_away', 409);
    try { return { pack, zip, files: openPack(pack, zip) }; } catch {
      // It was changed on the disk. It can be downloaded again.
      await this.downloaded?.remove(pack);
      throw new LumenError('sample_away', 409);
    }
  }

  /** Every file of a pack, by the paths of its own list. */
  async contents(id: string) {
    const { pack, files } = await this.open(id);
    return { pack, files: files.map(({ path, size }) => ({ path, size, read: willRead(path) })) };
  }

  /** One of them. A path that is not in the list leads nowhere. */
  async read(id: string, path: string) {
    const file = (await this.open(id)).files.find((item) => item.path === path);
    if (!file) throw missing();
    return { name: path.split('/').at(-1)!, bytes: await file.read() };
  }

  /** The same as text, read the way it is read later. A file that is not read is still shown when it is made of words. */
  async text(id: string, path: string, signal?: AbortSignal) {
    const { bytes } = await this.read(id, path);
    const type = readAs(path);
    return type ? (await extractDocument(bytes, type, signal)).text : wordsOf(bytes);
  }
}
