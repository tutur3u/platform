'use client';

import { useQuery } from '@tanstack/react-query';
import {
  type MessageContent,
  messageMediaIds,
} from '@tuturuuu/users-core/lib/message-content';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { isStorageFullError } from './api';
import {
  MessageFileError,
  prepareFile,
  type PreparedFile,
} from './message-file';
import {
  finishMessageUpload,
  listMessageFiles,
  type MediaSource,
  startMessageUpload,
} from './message-media-api';

/** A file as the page shows it: `percent` while it is being uploaded. */
export type ShownFile = { url: string; percent?: number };
type Files = {
  shown: Record<string, ShownFile>;
  /** Looking up links. */
  pending: boolean;
};

const FilesContext = createContext<Files>({ shown: {}, pending: false });
export const useMessageFile = (id: string) => {
  const { pending, shown } = useContext(FilesContext);
  return { file: shown[id], pending };
};

export const MessageFilesProvider = ({
  children,
  files,
}: {
  children: ReactNode;
  files: Files;
}) => <FilesContext.Provider value={files}>{children}</FilesContext.Provider>;

/** Links last an hour on the server. */
const FRESH_MS = 30 * 60_000;

/** The files a message shows: those just added here, and those stored before. */
export function useMessageFiles(
  wsId: string,
  content: MessageContent | null,
  source: MediaSource = 'parent-portal/announcements/media'
) {
  const [added, setAdded] = useState<Record<string, ShownFile>>({});
  const urls = useRef<string[]>([]);
  useEffect(
    () => () => {
      for (const url of urls.current) URL.revokeObjectURL(url);
    },
    []
  );
  const ids = useMemo(
    () => (content ? messageMediaIds(content).sort() : []),
    [content]
  );
  const stored = ids.filter((id) => !added[id]);
  const links = useQuery({
    queryKey: ['parent-portal', wsId, 'message-media', source, stored],
    queryFn: () => listMessageFiles(wsId, source, stored),
    enabled: stored.length > 0,
    refetchOnWindowFocus: false,
    retry: 1,
    staleTime: FRESH_MS,
  });
  const files = useMemo<Files>(() => {
    const shown = { ...added };
    for (const { id, url } of links.data?.media ?? []) shown[id] ??= { url };
    return { shown, pending: links.isFetching };
  }, [added, links.data, links.isFetching]);

  const upload = useCallback(
    /**
     * `place` puts the file in the text as soon as it has an ID, and answers
     * how to take it out again should the upload fail.
     */
    async (
      file: File,
      place: (id: string, prepared: PreparedFile) => () => void
    ) => {
      let undo: (() => void) | undefined;
      try {
        const prepared = await prepareFile(file);
        const started = await startMessageUpload(
          wsId,
          source,
          prepared.kind,
          prepared.file
        );
        const { id } = started;
        const url = URL.createObjectURL(prepared.file);
        urls.current.push(url);
        const show = (percent?: number) =>
          setAdded((all) => ({
            ...all,
            [id]: { url, ...(percent !== undefined && { percent }) },
          }));
        show(0);
        undo = place(id, prepared);
        await finishMessageUpload(wsId, source, started, prepared.file, show);
        show();
      } catch (error) {
        undo?.();
        if (error instanceof MessageFileError) throw error;
        throw new MessageFileError(
          isStorageFullError(error) ? 'storage_full' : 'failed'
        );
      }
    },
    [source, wsId]
  );

  return {
    files,
    upload,
    /** Every file is stored, so the message can be saved or sent. */
    ready: ids.every((id) => {
      const file = files.shown[id];
      return file !== undefined && file.percent === undefined;
    }),
  };
}
