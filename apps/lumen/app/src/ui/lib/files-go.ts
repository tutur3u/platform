import { queryOptions, useQuery } from '@tanstack/react-query';
import { FILE_LIMITS, type Goes, NATIVE, type Native, type PicturesTold, type Receiver } from '../../chat-files/types';
import { fileSends } from '../../lookups/types';
import { api } from '../api';
import type { ChatFile } from '../chat-files';
import type { MessageKey } from '../i18n/en';

const nameOf = ({ record, kind, hash, bytes, seconds }: ChatFile) => record ? `record:${record}` : kind === 'picture' ? `picture:${hash ?? ''}` : kind === 'pdf' ? `pdf:${bytes ?? 0}` : kind === 'audio' || kind === 'video' ? `${kind}:${bytes ?? 0}:${seconds ?? 0}` : 'document';

/** Asked again while it is on screen: somebody can choose another model or index in another window. */
export const goesQuery = (files: readonly ChatFile[], provider: string | undefined, model: string | undefined) => {
  const query = new URLSearchParams([...(provider ? [['provider', provider], ['model', model ?? '']] : []), ...files.map((file) => ['file', nameOf(file)]),
    ...(files.some(({ asked }) => asked) ? files.map(({ asked }) => ['asked', String(asked ?? '')]) : [])]);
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

/** What the row said, for Send: who gets the files, and which of them go themselves. `whole` names them as they wait in the box. */
export const toldBy = (goes: Goes | undefined, files: readonly ChatFile[]): PicturesTold | undefined => {
  // Also when only words go: they are those of the very files in the row.
  if (!goes?.pictures) return goes?.originals && { originals: goes.originals };
  const { provider, model, place } = goes.pictures;
  return { provider, model, place, ...(goes.originals && { originals: goes.originals }), whole: files.flatMap(({ id }, at) => goes.files[at]?.native?.goes ? [id] : []) };
};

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

const GOES = { pdf: ['files.pdfGoes', 'files.pdfsGo'], audio: ['files.audioGoes', 'files.audiosGo'], video: ['files.videoGoes', 'files.videosGo'] } as const satisfies Record<Native, readonly [MessageKey, MessageKey]>;

/** The files a model can take as they are: which go so, and which only with their words. */
function wholeWords({ receivers, files, pictures, other, scans }: Goes, t: Say) {
  const who = receivers.find(({ uses }) => uses.includes('answer'))?.label;
  const of = (...kinds: Native[]) => files.filter(({ native }) => native && kinds.includes(native.kind));
  const [pdfs, media] = [of('pdf'), of('audio', 'video')];
  const [pdfsStay, mediaStay] = [pdfs, media].map((list) => list!.filter(({ native }) => !native!.goes)) as [Goes['files'], Goes['files']];
  const heard = media.length > 0 && Boolean(pictures?.takes?.includes('audio'));
  const going = files.some(({ native }) => native?.goes);
  return [
    ...NATIVE.flatMap((kind) => { const n = of(kind).filter(({ native }) => native!.goes).length; return n && who ? [t(GOES[kind][n === 1 ? 0 : 1], { who })] : []; }),
    ...(going && pictures ? [t('files.goesAgain', { n: fileSends(pictures.provider) })] : []),
    ...(pdfsStay.length ? pdfsStay.length < pdfs.length ? [t('files.pdfRest')] : scans ? [] : [t('files.pdfWords')] : []),
    ...(pdfsStay.length && scans ? [t('files.pdfScans')] : []),
    ...(mediaStay.length ? [t(heard ? 'files.mediaLong' : 'files.mediaNot'), ...(mediaStay.some(({ part }) => part === 'text') ? [t('files.mediaWords')] : [])] : []),
    ...(other ? [t(mediaStay.length ? 'files.otherTakes' : 'files.pdfOther', { name: other })] : []),
  ];
}

/** What holds for every file that goes as it is, for those who want to know more before they send it. */
export function goesDetails({ receivers, files }: Goes, t: Say) {
  const who = receivers.find(({ uses }) => uses.includes('answer'))?.label;
  return who && files.some(({ native }) => native?.goes) ? t('files.goesKept', { who }) : undefined;
}

/** Who gets what, in words. It says that nothing leaves only when nobody outside this computer gets anything. */
export function goesWords(goes: Goes, t: Say, language: string) {
  const { files, pictures } = goes;
  // Who gets a file itself gets its record too, with its name, its words and what somebody wrote there. The last sentence says it.
  const itself = files.filter(({ picture, part, native }) => pictures && (native?.goes || (picture && part === 'name'))).length;
  const alone = itself === files.length;
  const receivers = alone ? goes.receivers.flatMap((one) => { const uses = one.uses.filter((use) => use !== 'answer'); return uses.length ? [{ ...one, uses }] : []; }) : goes.receivers;
  const who = new Intl.ListFormat(language, { type: 'conjunction' }).format(receivers.map(({ label, place, uses }) =>
    `${place === 'network' ? t('files.onNetwork', { name: label }) : label} (${uses.map((use) => t(USE[use])).join(', ')})`));
  const has = (part: Goes['files'][number]['part']) => files.some((file) => file.part === part);
  return [
    ...pictureWords(goes, t), ...wholeWords(goes, t),
    ...(!goes.receivers.length ? [t('files.local')] : !receivers.length ? [] : has('text') ? [t('files.goes', { who }), ...(has('saved') ? [t('files.goesSaved')] : [])]
      : [t(has('saved') ? 'files.goesOnlySaved' : itself && !alone ? 'files.goesOtherNames' : 'files.goesNames', { who })]),
    ...(goes.receivers.some(({ place }) => place === 'linked') ? [t('models.linkedState')] : []),
    t(alone && files.some(({ native }) => native?.goes) ? files.length === 1 ? 'files.recordGoes' : 'files.recordsGo' : 'files.saved'),
  ].join(' ');
}
