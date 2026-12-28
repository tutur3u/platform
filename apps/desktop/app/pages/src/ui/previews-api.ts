import { queryOptions } from '@tanstack/react-query';
import type { SourceFile } from '../previews/source-types';
import type { TablePreview } from '../previews/table-types';
import type { Original } from '../chat-files/types';
import { decodeText } from '../previews/csv';
import { api, apiBlob } from './api';
import { fileBase64 } from './lib/import-files';

const place = (record: string) => `/api/records/${encodeURIComponent(record)}/file`;
/** The file in a connected folder or zip that a record was read from. Asked again whenever the record opens, because it can move. */
export const sourceFileQuery = (record: string) => queryOptions({
  queryKey: ['chat-file', 'source', record], staleTime: 0, retry: false,
  queryFn: () => api<{ file: SourceFile | null; /** Its name may mean passwords or keys, so no original is added. */ closed: boolean }>(place(record)),
});
export const keepSource = (record: string) => api<{ original: Original }>(`${place(record)}/keep`, { method: 'POST' });
export const showSource = (record: string) => api<{ shown: true }>(`${place(record)}/show`, { method: 'POST' });
export const giveOriginal = async (record: string, file: File) =>
  api<{ original: Original }>(`${place(record)}/original`, { method: 'POST', body: { name: file.name, data: await fileBase64(file) } });
/** The file itself, new on every call. */
export const sourceBytes = async (record: string) => (await apiBlob(`${place(record)}/content`)).arrayBuffer();
/** The whole text of a file, where the record holds only its beginning. */
export const sourceTextQuery = (record: string) => queryOptions({
  queryKey: ['chat-file', 'source-text', record], staleTime: 0, gcTime: 30_000, retry: false,
  queryFn: async () => decodeText(new Uint8Array(await sourceBytes(record))),
});
export const sourceTable = (record: string) => `${place(record)}/table`;
export const sourceDocument = (record: string) => `${place(record)}/document`;

/** Tables are large, so they stay in memory only while they are open and shortly after. */
export const tableQuery = (address: string) => queryOptions({
  queryKey: ['chat-file', 'table', address], staleTime: Infinity, gcTime: 30_000, retry: false,
  queryFn: ({ signal }) => api<TablePreview>(address, { signal }),
});
