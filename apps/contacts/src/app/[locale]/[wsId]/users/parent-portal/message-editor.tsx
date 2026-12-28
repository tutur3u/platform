'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Copy, Trash2, Undo2 } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';
import {
  isDraftLimitError,
  isMessageChangedError,
  isNoRecipientsError,
  isNotFoundError,
} from './api';
import { LoadingRows } from './loading-rows';
import {
  deleteMessageDraft,
  listMessagePeople,
  MESSAGE_BODY_LIMIT,
  MESSAGE_TITLE_LIMIT,
  saveMessageDraft,
  sendMessage,
  sendMessageToMore,
  withdrawMessage,
} from './message-api';
import { NOBODY, type OpenMessage, reached } from './message-model';
import { formatMessageTime } from './message-time';
import { RecipientPicker } from './recipient-picker';
import { ConfirmDialog, LeaveDialog } from './send-dialogs';

/**
 * One message: its words and who gets it. A draft can be saved unfinished; a
 * sent message keeps its words and can go to more parents.
 */
export function MessageEditor({
  leaving,
  message,
  onChange,
  onClose,
  onLeave,
  onStay,
  onOpen,
  wsId,
}: {
  /** Staff asked to go elsewhere while the draft has unsaved changes. */
  leaving: boolean;
  message: OpenMessage;
  onChange: (message: OpenMessage) => void;
  /** Back to the list, without asking about changes. */
  onClose: () => void;
  /** Goes where staff asked to, dropping unsaved changes. */
  onLeave: () => void;
  onStay: () => void;
  onOpen: (message: OpenMessage | null) => void;
  wsId: string;
}) {
  const t = useTranslations('parent-portal');
  const locale = useLocale();
  const field = useId();
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState<'send' | 'remove' | null>(null);
  const { audience, body, sent, title } = message;
  const queryKey = ['parent-portal', wsId, 'announcements'];
  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const directory = useQuery({
    queryKey: [...queryKey, 'people', sent?.id ?? null],
    queryFn: () => listMessagePeople(wsId, sent?.id),
    refetchOnWindowFocus: false,
    retry: false,
  });
  const count = directory.data ? reached(audience, directory.data).size : 0;
  const close = () => {
    setAsking(null);
    onClose();
  };
  const explain = (error: unknown, otherwise: 'send_failed' | 'save_failed') =>
    toast.error(
      t(
        `messages.${
          isMessageChangedError(error)
            ? 'changed'
            : isDraftLimitError(error)
              ? 'draft_limit'
              : isNoRecipientsError(error)
                ? 'no_recipients'
                : otherwise
        }`
      )
    );

  const save = useMutation({
    mutationFn: () => saveMessageDraft(wsId, message),
    onSuccess: ({ revision }) => {
      toast.success(t('messages.saved'));
      onChange({ ...message, dirty: false, revision });
      void refresh();
    },
    onError: (error) => explain(error, 'save_failed'),
  });
  const retry = useRef<{ key: string; id: string } | null>(null);
  const requestId = async () => {
    const actor = directory.data?.actorId;
    if (!actor) throw new Error('Missing message sender');
    const intent = JSON.stringify([
      actor,
      wsId,
      sent?.id,
      audience.everyone,
      [...audience.classIds].sort(),
      [...audience.parentIds].sort(),
    ]);
    const bytes = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(intent)
    );
    const key = 'portal-more-' + Array.from(new Uint8Array(bytes)).join('-');
    const id = sessionStorage.getItem(key) ?? crypto.randomUUID();
    sessionStorage.setItem(key, id);
    retry.current = { key, id };
    return id;
  };
  const send = useMutation({
    mutationFn: async () =>
      sent
        ? sendMessageToMore(wsId, sent.id, audience, await requestId())
        : sendMessage(wsId, {
            ...message,
            title: title.trim(),
            body: body.trim(),
          }),
    onSuccess: ({ recipients }) => {
      const entry = retry.current;
      if (entry && sessionStorage.getItem(entry.key) === entry.id) {
        sessionStorage.removeItem(entry.key);
      }
      retry.current = null;
      toast.success(
        recipients === 0
          ? t('messages.already_have')
          : t('messages.sent', { count: recipients })
      );
      close();
      void refresh();
    },
    onError: (error) => {
      setAsking(null);
      explain(error, 'send_failed');
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: async () => {
      if (sent) await withdrawMessage(wsId, sent.id);
      else if (message.revision > 0)
        await deleteMessageDraft(wsId, message.id, message.revision);
    },
    onSuccess: () => {
      toast.success(t(sent ? 'messages.withdrawn' : 'messages.deleted'));
      close();
      void refresh();
    },
    onError: (error) => {
      setAsking(null);
      toast.error(
        t(isNotFoundError(error) ? 'item_not_found' : 'action_failed')
      );
    },
  });
  const busy = save.isPending || send.isPending || remove.isPending;
  const blank = title.trim() === '' && body.trim() === '';
  const complete = title.trim() !== '' && body.trim() !== '';
  const edit = (change: Partial<OpenMessage>) =>
    onChange({ ...message, ...change, dirty: !sent });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          className="-ml-3"
          disabled={busy}
          onClick={() => onOpen(null)}
          size="sm"
          variant="ghost"
        >
          <ArrowLeft />
          {t('messages.all')}
        </Button>
        <div className="flex flex-wrap gap-2">
          {sent && (
            <Button
              disabled={busy}
              onClick={() =>
                onOpen({
                  id: crypto.randomUUID(),
                  revision: 0,
                  title,
                  body,
                  audience: NOBODY,
                  dirty: true,
                })
              }
              size="sm"
              variant="outline"
            >
              <Copy />
              {t('messages.copy')}
            </Button>
          )}
          {!sent?.withdrawn && (sent || message.revision > 0) && (
            <Button
              disabled={busy}
              onClick={() => setAsking('remove')}
              size="sm"
              variant="outline"
            >
              {sent ? <Undo2 /> : <Trash2 />}
              {t(sent ? 'withdraw' : 'messages.delete')}
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {sent ? (
          <article className="space-y-2">
            <h2 className="wrap-anywhere font-semibold text-lg">{title}</h2>
            <p className="flex flex-wrap items-center gap-2 text-muted-foreground text-sm">
              {t('messages.sent_at', {
                time: formatMessageTime(sent.sentAt, locale),
              })}
              {sent.withdrawn && (
                <Badge variant="outline">{t('state.revoked')}</Badge>
              )}
            </p>
            <p className="wrap-anywhere whitespace-pre-wrap text-sm">{body}</p>
          </article>
        ) : (
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor={`${field}-title`}>{t('messages.title')}</Label>
              <Input
                disabled={busy}
                id={`${field}-title`}
                maxLength={MESSAGE_TITLE_LIMIT}
                onChange={(event) => edit({ title: event.target.value })}
                value={title}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${field}-body`}>{t('messages.body')}</Label>
              <Textarea
                className="min-h-56"
                disabled={busy}
                id={`${field}-body`}
                maxLength={MESSAGE_BODY_LIMIT}
                onChange={(event) => edit({ body: event.target.value })}
                value={body}
              />
            </div>
          </div>
        )}
        <section aria-labelledby={`${field}-to`} className="space-y-2">
          <h2 className="font-medium text-sm" id={`${field}-to`}>
            {t(sent ? 'messages.people' : 'messages.send_to')}
          </h2>
          {directory.data ? (
            <RecipientPicker
              audience={audience}
              directory={directory.data}
              disabled={busy || Boolean(sent?.withdrawn)}
              onChange={(next) => edit({ audience: next })}
            />
          ) : directory.isPending ? (
            <LoadingRows />
          ) : (
            <div className="flex flex-wrap items-center gap-3" role="alert">
              <p className="text-destructive text-sm">
                {t('messages.people_failed')}
              </p>
              <Button
                disabled={directory.isFetching}
                onClick={() => void directory.refetch()}
                size="sm"
                variant="outline"
              >
                {t('records.retry')}
              </Button>
            </div>
          )}
        </section>
      </div>

      {!sent?.withdrawn && (
        <div className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-background p-4 shadow-sm">
          <p aria-live="polite" className="text-sm">
            {count > 0
              ? t('messages.recipients', { count })
              : t(sent ? 'messages.more_hint' : 'messages.nobody')}
          </p>
          <div className="flex flex-wrap gap-2">
            {!sent && (
              <Button
                disabled={busy || blank || !message.dirty}
                onClick={() => save.mutate()}
                variant="outline"
              >
                {t(
                  save.isPending
                    ? 'messages.saving'
                    : message.dirty || message.revision === 0
                      ? 'messages.save'
                      : 'messages.saved'
                )}
              </Button>
            )}
            <Button
              disabled={busy || !complete || count === 0}
              onClick={() => setAsking('send')}
            >
              {t('messages.send')}
            </Button>
          </div>
        </div>
      )}

      {asking === 'send' && (
        <ConfirmDialog
          confirm={t(send.isPending ? 'messages.sending' : 'messages.send')}
          description={t('messages.confirm_hint')}
          onClose={() => setAsking(null)}
          onConfirm={() => send.mutate()}
          open
          pending={send.isPending}
          title={t('messages.confirm', { count })}
        >
          {/* As it first appears in the parent app, which cuts long text. */}
          <div className="space-y-1 rounded-md border p-3 text-sm">
            <p className="wrap-anywhere font-medium">{title.trim()}</p>
            <p className="text-muted-foreground">{t('messages.from_center')}</p>
            <p className="wrap-anywhere line-clamp-3 whitespace-pre-wrap">
              {body.trim()}
            </p>
          </div>
        </ConfirmDialog>
      )}
      {asking === 'remove' && (
        <ConfirmDialog
          confirm={t(sent ? 'withdraw' : 'messages.delete')}
          description={t(
            sent ? 'messages.withdraw_hint' : 'messages.delete_hint'
          )}
          destructive
          onClose={() => setAsking(null)}
          onConfirm={() => remove.mutate()}
          open
          pending={remove.isPending}
          title={t(sent ? 'messages.withdraw_title' : 'messages.delete_title')}
        />
      )}
      {leaving && (
        <LeaveDialog
          onClose={onStay}
          onDiscard={onLeave}
          onSave={() => save.mutate(undefined, { onSuccess: onLeave })}
          pending={save.isPending}
        />
      )}
    </div>
  );
}
