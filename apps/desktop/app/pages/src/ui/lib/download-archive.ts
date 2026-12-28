import { apiDownload } from '../api';
import { downloadBlob } from './download';

type SaveFile = (options: { suggestedName: string }) => Promise<{ createWritable(): Promise<WritableStream<Uint8Array>> }>;

export async function downloadArchive(path: string, name: string) {
  const save = (window as Window & { showSaveFilePicker?: SaveFile }).showSaveFilePicker;
  if (!save) {
    downloadBlob(name, await (await apiDownload(path)).blob());
    return;
  }
  let file: Awaited<ReturnType<SaveFile>>;
  try {
    file = await save.call(window, { suggestedName: name });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    if (error instanceof DOMException && error.name === 'SecurityError') {
      downloadBlob(name, await (await apiDownload(path)).blob());
      return;
    }
    throw error;
  }
  const response = await apiDownload(path);
  if (!response.body) throw new Error('Archive stream missing');
  await response.body.pipeTo(await file.createWritable());
}
