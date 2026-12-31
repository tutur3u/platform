import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { readsOf, receiversOf } from '../../../../../src/shared/chat-files';
import { FILE_LIMITS } from '../../../chat-files/types';
import { type AddProblem, type ChatFile, readFiles } from '../../chat-files';
import { filesGoQuery, type SentFiles } from './calls';
import type { Chosen } from './types';
import { VAL } from './val-models';

/** What the engine calls a file that waits here. It gets no name and no bytes before Send. */
export const waitingName = ({ kind, hash, bytes, seconds }: ChatFile) =>
  kind === 'picture'
    ? `picture:${hash ?? ''}`
    : kind === 'pdf'
      ? `pdf:${bytes ?? 0}`
      : kind === 'audio' || kind === 'video'
        ? `${kind}:${bytes ?? 0}:${seconds ?? 0}`
        : 'document';

/** The files of the next question. They are only in this page until it is sent. */
export function useFiles(
  model: Pick<Chosen, 'provider' | 'model'> | undefined,
  onProblem: (problem: AddProblem) => void
) {
  const [files, setFiles] = useState<ChatFile[]>([]);
  const [reading, setReading] = useState(0);
  /** Also those that are still being read, so that two drops at once stay within the limit. */
  const count = useRef(0);
  const isVal = model?.provider === VAL;
  const names = files.map(waitingName);
  const go = useQuery({
    ...filesGoQuery(names, isVal ? undefined : model),
    enabled: files.length > 0 && !isVal,
  });

  async function add(list: File[]) {
    if (!list.length) return;
    const before = count.current;
    count.current = Math.min(FILE_LIMITS.files, before + list.length);
    setReading((now) => now + 1);
    try {
      const { files: found, problems } = await readFiles(list, before);
      count.current -= count.current - before - found.length;
      setFiles((now) => [...now, ...found]);
      if (problems[0]) onProblem(problems[0]);
    } finally {
      setReading((now) => now - 1);
    }
  }
  function remove(file: ChatFile) {
    count.current -= 1;
    setFiles((now) => now.filter((one) => one !== file));
  }
  /** What goes with the question. The app keeps the files and sends them, and until it did they stay here. */
  async function take(): Promise<SentFiles | undefined> {
    const { data } = go;
    if (!files.length || !data) return undefined;
    const list = await Promise.all(
      files.map(async (one) => ({
        name: one.name,
        as: waitingName(one),
        bytes: new Uint8Array(await one.file!.arrayBuffer()),
      }))
    );
    return {
      list,
      who: receiversOf(data),
      reads: files.map((_, at) => readsOf(data, at)),
    };
  }
  return {
    files,
    isReading: reading > 0,
    isVal,
    goes: files.length ? go.data : undefined,
    isUnknown: go.isError && !go.data,
    /** Nothing is sent before the person could read who gets the files. */
    isReady: !files.length || (!reading &&
        !isVal &&
        Boolean(go.data) &&
        !files.some((_, at) => readsOf(go.data!, at) === 'not')),
    /** Something else would happen with them now, so it is asked again. */
    look: () => void go.refetch(),
    add: (list: File[]) => void add(list),
    remove,
    take,
    clear() {
      count.current = 0;
      setFiles([]);
    },
  };
}
