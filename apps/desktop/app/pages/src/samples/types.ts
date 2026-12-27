/** The version of the description of a pack. A pack with another one is left out. */
export const SAMPLE_FORMAT = 1;
/** Where the packs are among the files of the interface, which every kind of Lumen carries. */
export const SAMPLE_ASSETS = '/assets/samples/';
export const SAMPLE_TYPES = ['txt', 'md', 'csv', 'tsv', 'json', 'html', 'pdf', 'docx', 'xlsx', 'pptx', 'eml', 'png', 'jpg', 'mp4'] as const;
export type SampleType = (typeof SAMPLE_TYPES)[number];

type Both<T> = { en: T; vi: T };

/** What Lumen knows about a pack without opening it. */
export interface SamplePack {
  format: typeof SAMPLE_FORMAT; id: string;
  name: Both<string>; story: Both<string>; notice?: Both<string>; inside: Both<string[]>;
  /** Only questions. Their answers are nowhere in Lumen. */
  questions: { language: 'en' | 'vi'; text: string }[];
  /** Files that can be looked at before the pack is opened. */
  preview: string[];
  files: Partial<Record<SampleType, number>>;
  /** The size of the zip, and of everything in it. */
  bytes: number; unpacked: number;
  sha256: string;
  /** Part of its address in the archive. Without one it only comes with Lumen. */
  version?: string;
}

/** A pack that is not on this computer yet, or not all of it. `error` is why it did not come. */
export interface PackDownload { state: 'waiting' | 'loading' | 'stopped' | 'failed'; /** Bytes that are here. */ done: number; error?: string }

/**
 * `project` holds this pack already, or only its beginning when Lumen was closed in between. `unread` are the types in it
 * that this Lumen cannot read: they can be looked at, and are in no search or answer.
 */
export interface SampleList { packs: (SamplePack & {
  project?: string; unfinished?: true; unread: SampleType[];
  /** Its files are on this computer. `downloaded` ones can be removed again, the others came with Lumen. */
  here: boolean; downloaded?: true; download?: PackDownload;
})[] }
export interface SampleLoaded { project: string; /** The zip in it, whose page shows the reading. Absent when the project was there before. */ source?: string }

/**
 * One file of a pack. `read` says whether Lumen reads its type. Once the pack has a project: `record` is what came of it there,
 * `waiting` that it has not been looked at yet, and `left` that it holds nothing to read.
 */
export interface SampleFile { path: string; size: number; read: boolean; record?: string; waiting?: true; left?: true }
export interface SampleContents { files: SampleFile[]; project?: string }

/** What saving came to. `saved` asks for the folder to be shown; the page never names a place on the disk. */
export type SampleSaved = { cancelled: true } | { saved: string; path: string; finder: boolean };

export const sampleType = (path: string) => SAMPLE_TYPES.find((type) => path.toLowerCase().endsWith(`.${type}`));
export const isPicture = (type?: SampleType) => type === 'png' || type === 'jpg';
