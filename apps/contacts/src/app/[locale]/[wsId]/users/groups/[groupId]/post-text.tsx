'use client';

import type { MessageContent } from '@tuturuuu/users-core/lib/message-content';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { MessageBodyEditor } from '../../parent-portal/message-body-editor';
import { MessageContentView } from '../../parent-portal/message-content-view';
import {
  MessageFilesProvider,
  useMessageFiles,
} from '../../parent-portal/message-files';

/** A text of a post: plain, and formatted when it has formatting or files. */
export type PostText = { text: string; content: MessageContent | null };

export const isSamePostText = (a: PostText, b: PostText) =>
  a.text === b.text && JSON.stringify(a.content) === JSON.stringify(b.content);

export function PostTextView({
  content,
  text,
  wsId,
}: PostText & { wsId: string }) {
  const { files } = useMessageFiles(wsId, content, 'post-media');
  return (
    <MessageFilesProvider files={files}>
      <MessageContentView body={text} content={content} />
    </MessageFilesProvider>
  );
}

/**
 * Where staff write a text of a post. It keeps its own words: showing another
 * text needs a new `key`.
 */
export function PostTextEditor({
  compact,
  disabled,
  label,
  limit,
  onBlocked,
  onChange,
  value,
  wsId,
}: {
  compact?: boolean;
  disabled: boolean;
  label: string;
  /** Characters, without the formatting. */
  limit: number;
  /** Whether saving has to wait: a file is uploading or the text is too long. */
  onBlocked: (blocked: boolean) => void;
  onChange: (value: PostText) => void;
  value: PostText;
  wsId: string;
}) {
  const t = useTranslations();
  const field = useId();
  const [unsupported, setUnsupported] = useState(false);
  const { files, ready, upload } = useMessageFiles(
    wsId,
    value.content,
    'post-media'
  );
  const tooLong = unsupported || value.text.length > limit;
  const blocked = tooLong || !ready;
  const report = useRef(onBlocked);
  report.current = onBlocked;
  useEffect(() => {
    report.current(blocked);
    return () => report.current(false);
  }, [blocked]);
  // An upload ends long after it began, when more was written.
  const latest = useRef(value);
  latest.current = value;

  return (
    <div className="grid gap-2">
      <p className="font-medium text-sm leading-none" id={field}>
        {label}
      </p>
      <MessageFilesProvider files={files}>
        <MessageBodyEditor
          body={value.text}
          compact={compact}
          content={value.content}
          disabled={disabled}
          labelledBy={field}
          onChange={({ body, content, unsupported: refused = false }) => {
            setUnsupported(refused);
            latest.current = {
              text: body ?? latest.current.text,
              content: content === undefined ? latest.current.content : content,
            };
            onChange(latest.current);
          }}
          upload={upload}
        />
      </MessageFilesProvider>
      <div className="flex min-h-5 items-start justify-between gap-3 text-xs">
        <p className="text-destructive" role={tooLong ? 'alert' : undefined}>
          {tooLong ? t('ws-user-groups.shorten_field') : null}
        </p>
        <p className={tooLong ? 'text-destructive' : 'text-muted-foreground'}>
          {value.text.length.toLocaleString()} / {limit.toLocaleString()}
        </p>
      </div>
    </div>
  );
}
