'use client';

import { FileText, Mic, Video } from '@tuturuuu/icons';
import type { HandedInAttempt } from '@tuturuuu/internal-api/posts';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

type Answer = HandedInAttempt['answers'][string];

/** What a family handed in for one question. */
export function HandedInAnswer({
  answer,
  number,
}: {
  answer: Answer | undefined;
  number: number;
}) {
  const t = useTranslations('homework_hand_in');
  if (!answer || (answer.files.length === 0 && !answer.text)) {
    return <p className="text-muted-foreground text-sm">{t('nothing')}</p>;
  }
  const ofKind = (kind: Answer['files'][number]['kind']) =>
    answer.files.filter((file) => file.kind === kind);
  const images = ofKind('image').filter(({ url }) => url);
  const pdfs = ofKind('pdf').filter(({ url }) => url);
  const missing = answer.files.filter(({ url }) => !url).length;
  return (
    <div className="space-y-3">
      {answer.text && (
        <p className="whitespace-pre-wrap rounded-md bg-muted p-3 wrap-anywhere">
          {answer.text}
        </p>
      )}
      {images.length > 0 && (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {images.map(({ id, url }, index) => (
            <li key={id}>
              <a
                className="block overflow-hidden rounded-md border focus-visible:outline-2 focus-visible:outline-ring"
                href={url ?? undefined}
                rel="noreferrer"
                target="_blank"
              >
                {/* A link that lasts an hour is not worth optimizing. */}
                <img
                  alt={t('open_image', { number: index + 1, question: number })}
                  className="aspect-square w-full object-cover"
                  loading="lazy"
                  src={url ?? undefined}
                />
              </a>
            </li>
          ))}
        </ul>
      )}
      {ofKind('audio').map(
        (file, index) =>
          file.url && (
            <Recording file={file} key={file.id}>
              <audio
                aria-label={t('file.audio', {
                  number: index + 1,
                  question: number,
                })}
                className="w-full"
                controls
                preload="metadata"
                src={file.url}
              />
            </Recording>
          )
      )}
      {ofKind('video').map(
        (file, index) =>
          file.url && (
            <Recording file={file} key={file.id}>
              <video
                aria-label={t('file.video', {
                  number: index + 1,
                  question: number,
                })}
                className="max-h-64 max-w-full rounded-md bg-muted"
                controls
                playsInline
                preload="metadata"
                src={file.url}
              />
            </Recording>
          )
      )}
      {pdfs.map(({ id, url }, index) => (
        <a
          className="flex w-fit items-center gap-2 text-sm underline underline-offset-4"
          href={url ?? undefined}
          key={id}
          rel="noreferrer"
          target="_blank"
        >
          <FileText aria-hidden="true" className="h-4 w-4" />
          {t('file.pdf', { number: index + 1 })}
        </a>
      ))}
      {Array.from({ length: missing }, (_, index) => (
        <p className="text-muted-foreground text-sm" key={index}>
          {t('file_missing')}
        </p>
      ))}
    </div>
  );
}

/** Names a player: a bare one is easily taken for part of the one above. */
function Recording({
  children,
  file: { kind, seconds },
}: {
  children: ReactNode;
  file: Answer['files'][number];
}) {
  const t = useTranslations('homework_hand_in');
  const Icon = kind === 'audio' ? Mic : Video;
  return (
    <figure className="space-y-2">
      <figcaption className="flex items-center gap-2 font-medium text-sm">
        <Icon aria-hidden="true" className="h-4 w-4" />
        {t(kind === 'audio' ? 'recording' : 'video')}
        {seconds !== null && (
          <span className="font-normal text-muted-foreground tabular-nums">
            {Math.floor(seconds / 60)}:
            {String(Math.floor(seconds % 60)).padStart(2, '0')}
          </span>
        )}
      </figcaption>
      {children}
    </figure>
  );
}
