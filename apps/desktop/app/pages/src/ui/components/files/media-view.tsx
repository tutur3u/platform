import { useEffect, useRef, useState } from 'react';
import { mediaUrl } from '../../chat-files';
import { useI18n } from '../../i18n';
import { useTakesFocus } from '../../lib/take-focus';

/** A recording or a video with the player of the browser. It starts only when somebody presses it, and it is read from memory. */
export function MediaView({ load, name, video }: { load: () => Promise<Uint8Array<ArrayBuffer>>; name: string; video: boolean }) {
  const { t } = useI18n();
  const box = useRef<HTMLVideoElement>(null);
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let [gone, made] = [false, undefined as string | undefined];
    load().then((bytes) => {
      if (gone) return;
      made = mediaUrl(bytes, name);
      setUrl(made);
      setFailed(!made);
    }, () => !gone && setFailed(true));
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, []);
  useTakesFocus(box, Boolean(url));
  // The menu of the player offers no other screen to play on, so nothing leaves this computer from here. "Save a copy" is the one way to save.
  const player = { ref: box, src: url, controls: true, controlsList: 'nodownload noremoteplayback', disableRemotePlayback: true, preload: 'metadata', 'aria-label': name, onError: () => setFailed(true) } as const;
  return (
    <div className="file-stage file-media" data-sound={video ? undefined : ''}>
      {failed ? <p role="status">{t('files.noPlay')}</p> : url && (video ? <video {...player} playsInline /> : <audio {...player} />)}
    </div>
  );
}
