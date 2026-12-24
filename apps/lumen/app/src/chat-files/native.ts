import type { CatalogModel } from '../model-catalog/types';
import { SWITCHES } from '../switches';
import type { Native } from './types';

/**
 * What a maker's models take as the file itself, from its own documentation on 23 December 2026. A model that is not named
 * here, or a maker that is not, takes nothing: it gets the words as before. Models on this computer say themselves whether
 * they see a picture, and none of their servers says that it takes more.
 */
interface Maker {
  /** The most that all files of one question may hold together, below what the maker allows for a whole request. */
  bytes: number;
  takes(model: CatalogModel): Native[];
}
const MB = 1024 * 1024;
const documents = ({ capabilities }: CatalogModel) => capabilities.includes('vision') && capabilities.includes('file-input');

const MAKERS: Record<string, Maker> = {
  // platform.claude.com/docs/en/build-with-claude/pdf-support: every model, 128 MB for a request.
  anthropic: { bytes: 60 * MB, takes: (model) => documents(model) ? ['pdf'] : [] },
  // Not OpenAI. Its documentation says that a model that sees gets the pages as pictures too, but with real requests GPT-6 Luna
  // and GPT-6.1 Terra got the words only, whatever the detail and the order (23 December 2026). A model comes here once it was seen to read a drawing.
  // ai.google.dev/gemini-api/docs/document-processing, /audio and /video-understanding: the Gemini models, for all three. Its general limit for what is sent inside a request is 20 MB as it travels, a third more than the file.
  google: { bytes: 14 * MB, takes: (model) => documents(model) && /^gemini-(?:\d|helium)/.test(model.model) && !/image|live|tts|omni/.test(model.model) ? ['pdf', 'audio', 'video'] : [] },
};

/** The least that is counted for one page: at most 3,000 tokens for its words and 1,568 for its picture (Anthropic, which counts the most). */
export const PAGE_TOKENS = 4_600;
/** The same for one second: 32 for sound, and at most 300 for video with its sound (Google). */
const SECOND_TOKENS = { audio: 32, video: 300 } as const;
/** All files of one question: 100 pages, 25 minutes of video or 4 hours of sound. The makers allow more, but all of it is paid for. */
export const MOST_TOKENS = 100 * PAGE_TOKENS;
/** What one page takes, with the tokens of its words. A page can hold far more of them than one that a person reads. */
export const pageTokens = (words: number) => Math.max(PAGE_TOKENS, 1_600 + words);

export const nativeOf = (provider: string, model: CatalogModel | undefined): Native[] => SWITCHES.nativeFiles && model ? MAKERS[provider]?.takes(model) ?? [] : [];
/** The makers that take a kind of file, for naming a model that can. */
export const makersOf = Object.keys(MAKERS);

/** How a file that waits is named when the page asks who gets it: its kind, its size and, of sound and video, its seconds. */
const NAMED = /^(pdf|audio|video):(\d{1,9})(?::(\d{1,9}))?$/;
export interface Size { kind: Native; bytes: number; /** Of a sound or video. 0 when the file does not say. */ seconds?: number }
export function sizeNamed(name: string): Size | undefined {
  const [, kind, bytes, seconds] = NAMED.exec(name) ?? [];
  return kind ? { kind: kind as Native, bytes: Number(bytes), ...(kind === 'pdf' ? {} : { seconds: Number(seconds ?? 0) }) } : undefined;
}
/** What a stored file is, for a model that takes some as they are. */
export const nativeKind = (mime: string): Native | undefined => mime === 'application/pdf' ? 'pdf' : mime.startsWith('audio/') ? 'audio' : mime.startsWith('video/') ? 'video' : undefined;

/** What a sound or video takes of the model's window. One that does not say how long it is could be of any length. The pages of a PDF are counted later. */
export const tokensOf = ({ kind, seconds }: Size) => kind === 'pdf' ? 0 : seconds ? seconds * SECOND_TOKENS[kind] : Infinity;
/** What all files of one question may take: never more than half of what the model holds. */
export const roomFor = (context: number) => Math.min(MOST_TOKENS, Math.floor(context / 2));

/** Which files go as they are: in their order, as long as all of them together stay below the maker's limit and in the model's room. */
export function fitting(provider: string, sizes: readonly Size[], context: number): boolean[] {
  let [bytes, room] = [MAKERS[provider]?.bytes ?? 0, roomFor(context)];
  return sizes.map((size) => {
    const fits = size.bytes <= bytes && tokensOf(size) <= room;
    if (fits) { bytes -= size.bytes; room -= tokensOf(size); }
    return fits;
  });
}
