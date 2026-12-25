'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Megaphone, Plus } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { toast } from '@tuturuuu/ui/sonner';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { AnnouncementDialog } from './announcement-dialog';
import {
  isNotFoundError,
  isPortalDisabledError,
  listParentPortalAnnouncements,
  type ParentPortalAnnouncement,
  withdrawParentPortalAnnouncement,
} from './api';
import { LoadingRows } from './loading-rows';

/** Messages to every verified family, with how many have read them. */
export function Announcements({ wsId }: { wsId: string }) {
  const t = useTranslations('parent-portal');
  const queryClient = useQueryClient();
  const [composing, setComposing] = useState(false);
  const queryKey = ['parent-portal', wsId, 'announcements'];
  const messages = useQuery({
    queryKey,
    queryFn: () => listParentPortalAnnouncements(wsId),
    retry: false,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const withdraw = useMutation({
    mutationFn: (id: string) => withdrawParentPortalAnnouncement(wsId, id),
    onSuccess: () => {
      toast.success(t('messages.withdrawn'));
    },
    onError: (error) => {
      toast.error(
        t(isNotFoundError(error) ? 'item_not_found' : 'action_failed')
      );
    },
    onSettled: refresh,
  });

  if (messages.isPending) return <LoadingRows />;
  if (messages.isError) {
    return (
      <div className="flex flex-wrap items-center gap-3" role="alert">
        <p className="text-destructive text-sm">
          {t(
            isPortalDisabledError(messages.error)
              ? 'portal_disabled'
              : 'unavailable'
          )}
        </p>
        <Button
          disabled={messages.isFetching}
          onClick={() => void messages.refetch()}
          size="sm"
          variant="outline"
        >
          {t('records.retry')}
        </Button>
      </div>
    );
  }

  const { announcements, recipients } = messages.data;
  const compose = (
    <Button disabled={recipients === 0} onClick={() => setComposing(true)}>
      <Plus />
      {t('messages.new')}
    </Button>
  );
  return (
    <div className="space-y-4">
      {announcements.length === 0 ? (
        <Empty
          action={compose}
          description={t(
            recipients === 0 ? 'messages.no_recipients' : 'messages.empty_hint'
          )}
          icon={Megaphone}
          title={t('messages.empty')}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-muted-foreground text-sm">
              {t(
                recipients === 0
                  ? 'messages.no_recipients'
                  : 'messages.recipients',
                { count: recipients }
              )}
            </p>
            {compose}
          </div>
          <ul className="divide-y rounded-lg border">
            {announcements.map((message) => (
              <MessageRow
                key={message.id}
                message={message}
                onWithdraw={() => withdraw.mutate(message.id)}
                pending={withdraw.isPending}
              />
            ))}
          </ul>
        </>
      )}
      <AnnouncementDialog
        onOpenChange={setComposing}
        onSent={refresh}
        open={composing}
        recipients={recipients}
        wsId={wsId}
      />
    </div>
  );
}

function MessageRow({
  message,
  onWithdraw,
  pending,
}: {
  message: ParentPortalAnnouncement;
  onWithdraw: () => void;
  pending: boolean;
}) {
  const t = useTranslations('parent-portal');
  const locale = useLocale();
  return (
    <li className="flex flex-wrap items-start gap-3 p-3">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="wrap-anywhere font-medium">{message.title}</p>
        <p className="whitespace-pre-wrap wrap-anywhere text-sm">
          {message.body}
        </p>
        <p className="text-muted-foreground text-xs">
          <time dateTime={message.sentAt}>
            {new Intl.DateTimeFormat(locale, {
              dateStyle: 'medium',
              timeStyle: 'short',
              // The centre's clock, whatever the viewer's zone.
              timeZone: 'Asia/Ho_Chi_Minh',
            }).format(new Date(message.sentAt))}
          </time>
          {' · '}
          {t('messages.read', {
            read: message.read,
            recipients: message.recipients,
          })}
        </p>
      </div>
      {message.withdrawn ? (
        <Badge variant="outline">{t('state.revoked')}</Badge>
      ) : (
        <Button
          aria-label={t('withdraw_item', { item: message.title })}
          disabled={pending}
          onClick={onWithdraw}
          size="sm"
          variant="ghost"
        >
          {t('withdraw')}
        </Button>
      )}
    </li>
  );
}
