import {
  deleteMailDraftAttachment,
  type MailAttachment,
  uploadMailDraftAttachment,
} from '@tuturuuu/internal-api';
import { withAppBase } from '@tuturuuu/start-bridge/app-url';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import {
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { MailImageNodes } from './mail-composer-image-nodes';
import {
  MailInlineImageError,
  prepareMailInlineImage,
} from './mail-inline-image-preparation';
import {
  isMediaInFlight,
  isMediaSettled,
  type MailMediaOwner,
  summarizeMedia,
} from './mail-composer-upload-state';
import { MailUploadStore } from './mail-composer-upload-store';

const DECODE_TIMEOUT_MS = 15_000;

/** Natural size of an image URL once decoded; null when it cannot be decoded. */
export function decodeMailImage(src: string) {
  return new Promise<{ height: number; width: number } | null>((resolve) => {
    if (typeof Image === 'undefined') return resolve(null);
    const image = new Image();
    const timer = setTimeout(() => resolve(null), DECODE_TIMEOUT_MS);
    const settle = (ok: boolean) => {
      clearTimeout(timer);
      resolve(
        ok && image.naturalWidth > 0
          ? { height: image.naturalHeight, width: image.naturalWidth }
          : null
      );
    };
    if (typeof image.decode === 'function') {
      image.src = src;
      image.decode().then(
        () => settle(true),
        () => settle(false)
      );
    } else {
      image.onload = () => settle(true);
      image.onerror = () => settle(false);
      image.src = src;
    }
  });
}

/**
 * Composer-facing wrapper around the upload store: wires the real transport,
 * the editor's node operations and the remove-failed toast. React sees only
 * item snapshots, so uploads never re-render the editor. Every action that
 * changes the message (adding or removing media) marks the draft dirty first.
 */
export function useMailComposerUploads({
  copying,
  draftIdRef,
  ensureDraft,
  mailboxId,
  markDirty,
  workspaceId,
}: {
  copying?: () => boolean;
  draftIdRef: RefObject<string | null>;
  /** Create the draft (flushing the latest body) when it does not exist yet. */
  ensureDraft: () => Promise<string | null>;
  mailboxId: string;
  markDirty: () => void;
  workspaceId: string;
}) {
  const t = useTranslations('mail');
  // Read only for what is current right now. Anything that outlives a render
  // (an upload, a delete) uses the owner captured when it was created.
  const latest = useRef({
    copying,
    ensureDraft,
    mailboxId,
    markDirty,
    t,
    workspaceId,
  });
  latest.current = {
    copying,
    ensureDraft,
    mailboxId,
    markDirty,
    t,
    workspaceId,
  };
  const nodesRef = useRef<MailImageNodes | null>(null);

  const [store] = useState(
    () =>
      new MailUploadStore({
        createObjectUrl: (file) => URL.createObjectURL(file),
        decodeImage: (src) => decodeMailImage(withAppBase(src)),
        draftId: () => draftIdRef.current,
        ensureDraft: () => latest.current.ensureDraft(),
        imageSource: (owner, attachmentId) =>
          `/api/v1/workspaces/${owner.workspaceId}/mail/mailboxes/${owner.mailboxId}/drafts/${owner.draftId}/attachments/${attachmentId}`,
        newId: () => crypto.randomUUID(),
        nodes: () => nodesRef.current,
        onUploadFailed: (item, error) =>
          toast.error(latest.current.t('upload_failed'), {
            description: `${item.name}: ${error instanceof Error ? error.message : latest.current.t('upload_failed')}`,
          }),
        onRemoveFailed: (item, retry) =>
          toast.error(latest.current.t('remove_failed', { name: item.name }), {
            action: { label: latest.current.t('retry'), onClick: retry },
          }),
        remove: (owner, attachmentId) =>
          deleteMailDraftAttachment(
            owner.workspaceId,
            owner.mailboxId,
            owner.draftId,
            attachmentId
          ),
        revokeObjectUrl: (url) => URL.revokeObjectURL(url),
        scope: () => ({
          mailboxId: latest.current.mailboxId,
          workspaceId: latest.current.workspaceId,
        }),
        // The shared transport takes a custom fetch; wrapping it adds
        // cancellation without changing the transport.
        upload: async ({ contentId, file, inline, owner, signal }) => {
          let prepared = file;
          if (inline) {
            try {
              prepared = await prepareMailInlineImage(file, signal);
            } catch (error) {
              if (error instanceof MailInlineImageError)
                throw new Error(latest.current.t(error.code));
              throw error;
            }
          }
          return (
            await uploadMailDraftAttachment(
              owner.workspaceId,
              owner.mailboxId,
              owner.draftId,
              prepared,
              prepared.name,
              { contentId, disposition: inline ? 'inline' : 'attachment' },
              { fetch: (input, init) => fetch(input, { ...init, signal }) }
            )
          ).attachment;
        },
      })
  );
  const snapshot = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot
  );
  useEffect(() => () => store.dispose(), [store]);

  const summary = useMemo(
    () => summarizeMedia(snapshot.items),
    [snapshot.items]
  );
  const setNodes = useCallback((nodes: MailImageNodes | null) => {
    nodesRef.current = nodes;
  }, []);

  return {
    addFiles: useCallback(
      (files: FileList | File[], inline = false) => {
        latest.current.markDirty();
        store.addFiles(Array.from(files), inline);
      },
      [store]
    ),
    announcement: snapshot.announcement,
    announcementSeq: snapshot.announcementSeq,
    attachments: snapshot.attachments,
    cancelAll: useCallback(() => store.cancelAll(), [store]),
    inFlight: isMediaInFlight(summary),
    items: snapshot.items,
    onNodesChange: useCallback(() => store.reconcileNodes(), [store]),
    /** Remove a chip or a failed placeholder by item id. */
    remove: useCallback(
      (id: string) => {
        if (latest.current.copying?.()) {
          toast.error(latest.current.t('save_failed'));
          return;
        }
        latest.current.markDirty();
        store.remove(id);
      },
      [store]
    ),
    /** Remove one image node by instance id (editor toolbar and keyboard). */
    removeImage: useCallback(
      (instanceId: string) => {
        if (latest.current.copying?.()) {
          toast.error(latest.current.t('save_failed'));
          return;
        }
        latest.current.markDirty();
        store.removeImage(instanceId);
      },
      [store]
    ),
    adopt: useCallback(
      (
        items: MailAttachment[],
        owner: MailMediaOwner,
        rewrite: (src: string) => string
      ) => {
        nodesRef.current?.remapSources(rewrite);
        store.adopt(items, owner);
      },
      [store]
    ),
    reset: useCallback(
      (items: MailAttachment[], owner: MailMediaOwner | null) =>
        store.reset(items, owner),
      [store]
    ),
    retry: useCallback((id: string) => store.retry(id), [store]),
    setNodes,
    settled: isMediaSettled(summary),
    summary,
  };
}
