'use client';

import { Paperclip, RefreshCw, X } from '@tuturuuu/icons';
import {
  discardMeetChatFile,
  uploadMeetChatFile,
} from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef, useState } from 'react';
import {
  rejectChatFile,
  formatChatFileSize,
} from '../lib/chat-attachment-policy';
import {
  appendChatUpload,
  chatUploadErrorKey,
  chatUploadsBlockSend,
  isChatUploadAbort,
  patchChatUpload,
  readyChatUploadIds,
  removeChatUpload,
  withoutReadyChatUploads,
  type ChatUploadItem,
} from '../lib/chat-attachment-upload';

type Translate = (
  key:
    | 'file_cancel'
    | 'file_retry'
    | 'file_too_large'
    | 'file_too_many'
    | 'file_type'
    | 'file_uploading'
    | 'remove_attachment'
) => string;

function previewFor(file: File) {
  return file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined;
}

export function useChatComposerFiles(meetingId: string, t: Translate) {
  const [items, setItems] = useState<ChatUploadItem[]>([]);
  const itemsRef = useRef(items);
  const mounted = useRef(true);
  const controllersRef = useRef(new Map<string, AbortController>());
  const filesRef = useRef(new Map<string, File>());
  itemsRef.current = items;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const controller of controllersRef.current.values())
        controller.abort();
      for (const item of itemsRef.current) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
        if (item.id)
          void discardMeetChatFile(meetingId, item.id).catch(() => undefined);
      }
    };
  }, [meetingId]);

  const upload = (item: ChatUploadItem, file: File) => {
    const controller = new AbortController();
    const controllers = controllersRef.current;
    controllers.set(item.key, controller);
    void uploadMeetChatFile(meetingId, file, {
      signal: controller.signal,
      onProgress: (loaded, total) => {
        if (!mounted.current || !total) return;
        setItems((current) =>
          patchChatUpload(current, item.key, {
            progress: Math.min(1, loaded / total),
          })
        );
      },
    })
      .then((receipt) => {
        controllers.delete(item.key);
        if (!mounted.current) {
          void discardMeetChatFile(meetingId, receipt.id).catch(
            () => undefined
          );
          return;
        }
        setItems((current) =>
          patchChatUpload(current, item.key, {
            status: 'ready',
            progress: 1,
            id: receipt.id,
            errorKey: undefined,
          })
        );
      })
      .catch((error: unknown) => {
        controllers.delete(item.key);
        if (!mounted.current || isChatUploadAbort(error)) return;
        const errorKey = chatUploadErrorKey(error);
        setItems((current) =>
          patchChatUpload(current, item.key, {
            status: 'failed',
            errorKey,
          })
        );
        toast.error(t(errorKey));
      });
  };
  const addFiles = (files: File[]) => {
    let count = itemsRef.current.length;
    for (const file of files) {
      const rejection = rejectChatFile(file, count);
      if (rejection) {
        toast.error(t(rejection));
        if (rejection === 'file_too_many') break;
        continue;
      }
      count += 1;
      const item: ChatUploadItem = {
        key: crypto.randomUUID(),
        name: file.name || 'file',
        size: file.size,
        contentType: file.type,
        previewUrl: previewFor(file),
        status: 'uploading',
        progress: 0,
      };
      filesRef.current.set(item.key, file);
      setItems((current) => appendChatUpload(current, item));
      upload(item, file);
    }
  };

  const cancel = (key: string) => {
    controllersRef.current.get(key)?.abort();
    controllersRef.current.delete(key);
    const current = itemsRef.current.find((item) => item.key === key);
    if (current?.previewUrl) URL.revokeObjectURL(current.previewUrl);
    if (current?.id)
      void discardMeetChatFile(meetingId, current.id).catch(() => undefined);
    filesRef.current.delete(key);
    setItems((all) => removeChatUpload(all, key));
  };

  const retry = (key: string) => {
    const file = filesRef.current.get(key);
    const current = itemsRef.current.find((item) => item.key === key);
    if (!file || !current) return;
    const next = {
      ...current,
      status: 'uploading' as const,
      progress: 0,
      errorKey: undefined,
    };
    setItems((all) => patchChatUpload(all, key, next));
    upload(next, file);
  };

  return {
    items,
    addFiles,
    cancel,
    retry,
    uploading: chatUploadsBlockSend(items),
    readyIds: readyChatUploadIds(items),
    clearReady() {
      setItems((current) => {
        for (const item of current) {
          if (item.status !== 'ready') continue;
          if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
          filesRef.current.delete(item.key);
        }
        return withoutReadyChatUploads(current);
      });
    },
  };
}

export function ChatComposerFiles({
  items,
  t,
  onCancel,
  onRetry,
}: {
  items: readonly ChatUploadItem[];
  t: Translate;
  onCancel: (key: string) => void;
  onRetry: (key: string) => void;
}) {
  if (!items.length) return null;
  return (
    <ul className="space-y-1">
      {items.map((item) => (
        <li
          key={item.key}
          className="flex items-center gap-2 rounded-xl bg-muted p-2 text-xs"
        >
          {item.previewUrl ? (
            <img
              src={item.previewUrl}
              alt=""
              className="size-10 shrink-0 rounded-md object-cover"
            />
          ) : (
            <Paperclip className="size-4 shrink-0" />
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate">{item.name}</span>
            <span className="text-muted-foreground">
              {formatChatFileSize(item.size)}
              {item.status === 'failed' && item.errorKey
                ? ` · ${t(item.errorKey)}`
                : ''}
            </span>
            {item.status === 'uploading' && (
              <span
                className="mt-1 block h-1 overflow-hidden rounded-full bg-background"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(item.progress * 100)}
                aria-label={t('file_uploading')}
              >
                <span
                  className="block h-full bg-foreground"
                  style={{ width: `${Math.round(item.progress * 100)}%` }}
                />
              </span>
            )}
          </span>
          {item.status === 'failed' && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8 pointer-coarse:size-11"
              aria-label={t('file_retry')}
              onClick={() => onRetry(item.key)}
            >
              <RefreshCw className="size-4" />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8 pointer-coarse:size-11"
            aria-label={
              item.status === 'uploading'
                ? t('file_cancel')
                : t('remove_attachment')
            }
            onClick={() => onCancel(item.key)}
          >
            <X className="size-4" />
          </Button>
        </li>
      ))}
    </ul>
  );
}
