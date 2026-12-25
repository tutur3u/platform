import { ApiError, apiDownload } from '../api';

/** Every whole TAR file ends in this many empty bytes. */
const END = 1_024;

/**
 * Fetches the whole archive before anybody is asked where it goes, so whatever goes wrong leaves an older file as it is.
 * It is saved like every other download. The page's own save window needs the right to write files, which the Mac app gives no page.
 */
export async function readArchive(path: string) {
  const reader = (await apiDownload(path)).body?.getReader();
  let cut = !reader;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader!.read();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (error) {
        cut = true;
        throw error;
      }
    },
    cancel: (reason) => reader?.cancel(reason),
  });
  let archive: Blob;
  let end: Uint8Array;
  try {
    archive = await new Response(body).blob();
    end = new Uint8Array(await archive.slice(-END).arrayBuffer());
  } catch {
    // Lumen went on sending, so the browser had no room for it.
    throw new ApiError(cut ? 'archive_cut' : 'archive_too_large');
  }
  if (archive.size % 512 || end.length < END || end.some(Boolean)) throw new ApiError('archive_cut');
  return archive;
}
