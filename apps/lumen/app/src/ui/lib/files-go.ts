import { queryOptions, useQuery } from '@tanstack/react-query';
import { FILE_LIMITS, type Goes, type Receiver } from '../../chat-files/types';
import { api } from '../api';
import type { ChatFile } from '../chat-files';
import type { MessageKey } from '../i18n/en';

const nameOf = ({ record, kind, hash }: ChatFile) => record ? `record:${record}` : kind === 'picture' ? `picture:${hash ?? ''}` : 'document';

/** Asked again while it is on screen: somebody can choose another model or index in another window. */
export const goesQuery = (files: readonly ChatFile[], provider: string | undefined, model: string | undefined) => {
  const query = new URLSearchParams([...(provider ? [['provider', provider], ['model', model ?? '']] : []), ...files.map((file) => ['file', nameOf(file)])]);
  return queryOptions({
    // Every change of the settings makes the page ask again.
    queryKey: ['settings', 'files-go', query.toString()], staleTime: 0, gcTime: 0, refetchInterval: 5_000,
    queryFn: () => api<Goes>(`/api/chat-files/goes?${query}`),
  });
};
/** Nothing is sent before this has an answer, because the person could not have read it. */
export function useGoes(files: readonly ChatFile[], provider: string | undefined, model: string | undefined) {
  const most = files.length > FILE_LIMITS.files;
  const { data, isError } = useQuery({ ...goesQuery(files, provider, model), enabled: files.length > 0 && !most });
  return { goes: files.length && !most ? data : undefined, most, failed: isError && !data, ready: !files.length || (!most && Boolean(data)) };
}

type Say = (key: MessageKey, values?: Record<string, string | number>) => string;
const USE = { answer: 'files.forAnswer', search: 'files.forSearch', reading: 'files.forReading' } as const satisfies Record<Receiver['uses'][number], MessageKey>;

/** The pictures themselves, before the words: who looks at them, or that nobody does. */
function pictureWords({ receivers, files, reads, pictures }: Goes, t: Say) {
  const count = files.filter(({ picture }) => picture).length;
  if (!count) return [];
  if (!pictures) return [t('files.picturesNot'), ...(reads ? [t('files.picturesRead')] : [])];
  const answers = receivers.find(({ uses }) => uses.includes('answer'));
  if (!answers) return [t(count === 1 ? 'files.pictureHere' : 'files.picturesHere')];
  const who = answers.place === 'network' ? t('files.onNetwork', { name: answers.label }) : answers.label;
  return [t(count === 1 ? 'files.pictureGoes' : 'files.picturesGo', { who }), t('files.pictureSmall')];
}

/** Who gets what, in words. It says that nothing leaves only when nobody outside this computer gets anything. */
export function goesWords(goes: Goes, t: Say, language: string) {
  const { files, pictures } = goes;
  // Who looks at the pictures gets more than their names, and that is said already.
  const alone = pictures && files.every(({ picture, part }) => picture && part === 'name');
  const receivers = alone ? goes.receivers.flatMap((one) => { const uses = one.uses.filter((use) => use !== 'answer'); return uses.length ? [{ ...one, uses }] : []; }) : goes.receivers;
  const who = new Intl.ListFormat(language, { type: 'conjunction' }).format(receivers.map(({ label, place, uses }) =>
    `${place === 'network' ? t('files.onNetwork', { name: label }) : label} (${uses.map((use) => t(USE[use])).join(', ')})`));
  const has = (part: Goes['files'][number]['part']) => files.some((file) => file.part === part);
  return [
    ...pictureWords(goes, t),
    ...(!goes.receivers.length ? [t('files.local')] : !receivers.length ? [] : has('text') ? [t('files.goes', { who }), ...(has('saved') ? [t('files.goesSaved')] : [])]
      : [t(has('saved') ? 'files.goesOnlySaved' : 'files.goesNames', { who })]),
    t('files.saved'),
  ].join(' ');
}
