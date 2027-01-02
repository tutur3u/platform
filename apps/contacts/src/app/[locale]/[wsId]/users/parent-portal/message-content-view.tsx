'use client';

import { ImageOff, Play } from '@tuturuuu/icons';
import { Progress } from '@tuturuuu/ui/progress';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import {
  contentOfText,
  type MessageBlock,
  type MessageContent,
  type MessageInline,
  type MessageMedia,
  youTubeLink,
} from '@tuturuuu/users-core/lib/message-content';
import { useTranslations } from 'next-intl';
import type { CSSProperties, ReactNode } from 'react';
import { useMessageFile } from './message-files';

/** Shared with the editor, so a message looks the same before and after. */
export const MESSAGE_TEXT =
  'wrap-anywhere space-y-2 text-sm [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4 [&_h2]:font-semibold [&_h2]:text-base [&_ol]:list-decimal [&_ol]:space-y-1 [&_ol]:pl-6 [&_p]:min-h-5 [&_p]:whitespace-pre-wrap [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-6';

export function MessageFile({
  height,
  kind,
  mediaId,
  width,
}: MessageMedia['attrs']) {
  const t = useTranslations('parent-portal');
  const { file, pending } = useMessageFile(mediaId);
  const frame = { '--media-ratio': `${width} / ${height}` } as CSSProperties;
  const size = 'aspect-(--media-ratio) max-h-96 w-auto max-w-full';
  if (!file) {
    return pending ? (
      <Skeleton className={`${size} h-96`} style={frame} />
    ) : (
      <p className="flex items-center gap-2 rounded-md border border-dashed p-4 text-muted-foreground text-sm">
        <ImageOff className="size-4 shrink-0" />
        {t('messages.media.unavailable')}
      </p>
    );
  }
  return (
    <div className="relative w-fit max-w-full">
      {kind === 'image' ? (
        <img
          alt={t('messages.media.image')}
          className={`${size} rounded-md`}
          height={height}
          src={file.url}
          style={frame}
          width={width}
        />
      ) : (
        <video
          aria-label={t('messages.media.video')}
          className={`${size} rounded-md bg-foreground`}
          controls
          height={height}
          playsInline
          preload="metadata"
          src={file.url}
          style={frame}
          width={width}
        />
      )}
      {file.percent !== undefined && (
        <div className="absolute inset-x-2 bottom-2 space-y-1 rounded-md bg-background/90 p-2 text-xs">
          <p>{t('messages.media.uploading', { percent: file.percent })}</p>
          <Progress className="h-1" value={file.percent} />
        </div>
      )}
    </div>
  );
}

export function YouTubeVideo({ videoId }: { videoId: string }) {
  const t = useTranslations('parent-portal');
  return (
    <a
      aria-label={t('messages.media.youtube_open')}
      className="relative block aspect-video max-h-96 w-full max-w-lg overflow-hidden rounded-md bg-muted outline-ring focus-visible:outline-2"
      href={youTubeLink(videoId)}
      rel="noreferrer"
      target="_blank"
    >
      <img
        alt=""
        className="size-full object-cover"
        height={360}
        src={`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`}
        width={480}
      />
      <span className="absolute inset-0 m-auto flex size-12 items-center justify-center rounded-full bg-background/90 text-foreground">
        <Play className="size-5" />
      </span>
    </a>
  );
}

function Inline({ node }: { node: MessageInline }) {
  if (node.type === 'hardBreak') return <br />;
  return (node.marks ?? []).reduce<ReactNode>((inner, mark) => {
    switch (mark.type) {
      case 'bold':
        return <strong>{inner}</strong>;
      case 'italic':
        return <em>{inner}</em>;
      case 'underline':
        return <u>{inner}</u>;
      case 'link':
        return (
          <a href={mark.attrs.href} rel="noreferrer" target="_blank">
            {inner}
          </a>
        );
    }
  }, node.text);
}

const inlines = (content: MessageInline[] = []) =>
  content.map((node, index) => <Inline key={index} node={node} />);

function Block({ node }: { node: MessageBlock }) {
  switch (node.type) {
    case 'paragraph':
      return <p>{inlines(node.content)}</p>;
    case 'heading':
      return <h2>{inlines(node.content)}</h2>;
    case 'bulletList':
    case 'orderedList': {
      const items = node.content.map((item, index) => (
        <li key={index}>
          {item.content.map((child, row) => (
            <Block key={row} node={child} />
          ))}
        </li>
      ));
      return node.type === 'bulletList' ? (
        <ul>{items}</ul>
      ) : (
        <ol start={node.attrs.start}>{items}</ol>
      );
    }
    case 'media':
      return <MessageFile {...node.attrs} />;
    case 'youtube':
      return <YouTubeVideo videoId={node.attrs.videoId} />;
  }
}

/** A message as parents read it. Needs a MessageFilesProvider around it. */
export function MessageContentView({
  body,
  content,
}: {
  body: string;
  content: MessageContent | null;
}) {
  return (
    <div className={MESSAGE_TEXT}>
      {(content ?? contentOfText(body)).content.map((node, index) => (
        <Block key={index} node={node} />
      ))}
    </div>
  );
}
