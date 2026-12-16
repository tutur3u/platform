'use client';

import { Check, Lock, LogIn, RefreshCw, Send } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useMeetTool } from '../tools/context';

/** A signed-out guest, or a signed-in viewer the item does not admit. */
export type WorkspaceItemAccessVariant = 'guest' | 'restricted';

type RequestState =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'sent' }
  | { kind: 'failed' };

/**
 * What a viewer without access sees of the shared item. It names nothing
 * about the item: no title, app, workspace or id. A signed-in viewer can
 * ask the room for access once and check again; a signed-out guest is told
 * to sign in with a workspace account.
 */
export function WorkspaceItemAccessState({
  variant,
  onCheckAccess,
  checking = false,
}: {
  variant: WorkspaceItemAccessVariant;
  onCheckAccess?: () => void;
  checking?: boolean;
}) {
  const t = useTranslations('meet.call.workspace_items');
  const { sendRoomMessage } = useMeetTool();
  const [request, setRequest] = useState<RequestState>({ kind: 'idle' });

  async function requestAccess() {
    if (
      !sendRoomMessage ||
      request.kind === 'sending' ||
      request.kind === 'sent'
    )
      return;
    setRequest({ kind: 'sending' });
    try {
      await sendRoomMessage(t('access.request_chat'));
      setRequest({ kind: 'sent' });
    } catch {
      setRequest({ kind: 'failed' });
    }
  }

  const Icon = variant === 'guest' ? LogIn : Lock;

  return (
    <section
      aria-label={t('generic_title')}
      className="mx-auto flex w-full max-w-sm flex-1 flex-col items-center justify-center gap-3 py-6 text-center"
    >
      <span
        aria-hidden
        className="grid size-11 place-items-center rounded-xl bg-muted text-muted-foreground"
      >
        <Icon className="size-5" />
      </span>
      <div className="flex flex-col gap-1">
        <p className="font-semibold text-sm">{t('generic_title')}</p>
        <p className="text-muted-foreground text-sm">
          {variant === 'guest'
            ? t('access.guest_description')
            : t('access.restricted_description')}
        </p>
      </div>
      {variant === 'restricted' && (
        <div className="flex flex-wrap justify-center gap-2">
          {sendRoomMessage && (
            <RequestButton state={request} onRequest={requestAccess} />
          )}
          {onCheckAccess && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={checking}
              onClick={onCheckAccess}
            >
              <RefreshCw
                className={checking ? 'size-4 animate-spin' : 'size-4'}
              />
              {t('access.check')}
            </Button>
          )}
        </div>
      )}
      {request.kind === 'failed' && (
        <p role="alert" className="text-destructive text-sm">
          {t('access.request_failed')}
        </p>
      )}
    </section>
  );
}

function RequestButton({
  state,
  onRequest,
}: {
  state: RequestState;
  onRequest: () => void;
}) {
  const t = useTranslations('meet.call.workspace_items.access');
  switch (state.kind) {
    case 'sent':
      return (
        <p
          role="status"
          className="inline-flex h-8 items-center gap-1.5 text-muted-foreground text-sm"
        >
          <Check className="size-4 text-success" />
          {t('request_sent')}
        </p>
      );
    case 'idle':
    case 'sending':
    case 'failed':
      return (
        <Button
          type="button"
          size="sm"
          disabled={state.kind === 'sending'}
          onClick={onRequest}
        >
          <Send className="size-4" />
          {t('request')}
        </Button>
      );
  }
}
