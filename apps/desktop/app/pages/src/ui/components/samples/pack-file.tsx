import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { tableKind } from '../../../previews/kinds';
import { ApiError } from '../../api';
import { pictureUrl } from '../../chat-files';
import { useI18n } from '../../i18n';
import { extensionOf } from '../../lib/file-tree';
import { sampleBytes, sampleBytesQuery, sampleTable, sampleTextQuery } from '../../samples-api';
import { FileNote, FileText } from '../files/file-preview';
import { SavedTable } from '../files/file-table';
import { PdfView } from '../files/pdf-view';
import { PictureView } from '../files/picture-view';
import { useWordsView } from '../files/words-view';

const PICTURES = new Set(['png', 'jpg', 'jpeg', 'webp']);
const VIDEOS: Record<string, string> = { mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };
const SOUNDS: Record<string, string> = { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac' };
/** Drawn as words alone, although the file looks different. */
const WORDS_ONLY = new Set(['docx', 'pptx', 'html']);
export const nameOf = (path: string) => path.split('/').at(-1)!;
export const pictured = (path: string) => PICTURES.has(extensionOf(path));
export const filmed = (path: string) => extensionOf(path) in VIDEOS;
export const heard = (path: string) => extensionOf(path) in SOUNDS;

/** One file of a pack, drawn as it is drawn everywhere else. Nothing of it is saved or sent. */
export function PackFile({ pack, path }: { pack: string; path: string }) {
  const name = nameOf(path);
  const type = extensionOf(path);
  if (tableKind(name)) return <SavedTable address={sampleTable(pack, path)} name={name} words={<Words pack={pack} path={path} />} />;
  if (type === 'pdf') return <PdfView load={() => sampleBytes(pack, path)} name={name} words={<Words pack={pack} path={path} />} />;
  if (pictured(path)) return <Picture pack={pack} path={path} />;
  if (type in VIDEOS || type in SOUNDS) return <Player pack={pack} path={path} />;
  return <Words pack={pack} path={path} />;
}

function Words({ pack, path }: { pack: string; path: string }) {
  const { t, errorMessage } = useI18n();
  const { data, error } = useQuery(sampleTextQuery(pack, path));
  const view = useWordsView({ text: data?.text ?? '', name: nameOf(path), cut: false });
  if (error) return <FileNote text={error instanceof ApiError && error.code === 'data_file_format' ? t('samples.pack.noPreview') : errorMessage(error)} />;
  if (!data) return <FileNote text="" />;
  if (!data.text.trim()) return <FileNote text={t('files.noText')} />;
  if (view) return view;
  return <><FileText text={data.text} label={nameOf(path)} />{WORDS_ONLY.has(extensionOf(path)) && <p className="pack-file-note">{t('files.textOnly')}</p>}</>;
}

function Picture({ pack, path }: { pack: string; path: string }) {
  const { t, errorMessage } = useI18n();
  const { data, error } = useQuery(sampleBytesQuery(pack, path));
  const src = useMemo(() => { try { return data && pictureUrl(new Uint8Array(data)); } catch { return null; } }, [data]);
  if (src) return <PictureView src={src} alt={nameOf(path)} />;
  return <FileNote text={error ? errorMessage(error) : src === null ? t('samples.pack.noPreview') : ''} />;
}

/** A video or a sound plays from memory, and only when somebody starts it. */
function Player({ pack, path }: { pack: string; path: string }) {
  const { t, errorMessage } = useI18n();
  const { data, error } = useQuery(sampleBytesQuery(pack, path));
  const player = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [broken, setBroken] = useState(false);
  const type = extensionOf(path);
  useEffect(() => {
    if (!data || !player.current) return;
    const url = URL.createObjectURL(new Blob([data], { type: VIDEOS[type] ?? SOUNDS[type] }));
    player.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [data, type]);
  if (error || broken) return <FileNote text={error ? errorMessage(error) : t('samples.pack.noPlay')} />;
  const given = { ref: player, controls: true, preload: 'auto' as const, 'aria-label': nameOf(path), onError: () => setBroken(true) };
  return <div className="file-stage pack-player">{type in SOUNDS ? <audio {...given} /> : <video {...given} playsInline />}</div>;
}
