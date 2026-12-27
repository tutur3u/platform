import { FileRefused, type ModelPicture } from './types';

/**
 * Asks, and once more without the files when the maker does not take one of them. What was read out of them here goes
 * instead, as it is then: `again` prepares the question from what is left in `pictures`.
 */
export async function orInWords(ask: () => Promise<string>, pictures: Map<string, ModelPicture>, again: () => void): Promise<string> {
  try {
    return await ask();
  } catch (error) {
    if (!(error instanceof FileRefused)) throw error;
  }
  for (const [id, { mime }] of pictures) if (!mime.startsWith('image/')) pictures.delete(id);
  again();
  return ask();
}
