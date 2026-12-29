'use client';

import { Smartphone } from '@tuturuuu/icons';
import type { UserGroupPostHomeworkItem } from '@tuturuuu/internal-api/posts';
import type { UserGroupPost } from '@tuturuuu/types/db';
import { Button } from '@tuturuuu/ui/button';
import type { GroupPostRecipientRow } from '@tuturuuu/users-core/lib/group-post-recipient-types';
import { useTranslations } from 'next-intl';
import {
  AppStatus,
  canReachParent,
  SendToApp,
  SendToAppDialog,
} from '../../../../../reports/send-to-app';
import {
  type AppReport,
  useParentApp,
} from '../../../../../reports/use-parent-app';
import UserCard from './card';

interface Props {
  homework: UserGroupPostHomeworkItem[];
  recipients: GroupPostRecipientRow[];
  wsId: string;
  post: UserGroupPost;
  canUpdateUserGroupsPosts: boolean;
  canApprovePosts?: boolean;
  canSendToApp?: boolean;
}

export function UsersList({
  homework,
  recipients,
  wsId,
  post,
  canUpdateUserGroupsPosts,
  canApprovePosts = false,
  canSendToApp = false,
}: Props) {
  const t = useTranslations('parent-portal.from_reports');
  const rows = recipients.map((recipient) => ({
    recipient,
    report: {
      kind: 'daily',
      id: post.id ?? '',
      contactId: recipient.user_id,
      name: recipient.recipient,
      title: post.title ?? null,
      version: `${recipient.approval_status}/${recipient.reviewed}`,
    } satisfies AppReport,
  }));
  const app = useParentApp(
    wsId,
    rows.map(({ report }) => report),
    canSendToApp && Boolean(post.id)
  );
  const reachable = rows
    .map(({ report }) => report)
    .filter((report) => canReachParent(app.targetOf(report)));
  return (
    <>
      {app.on && (
        <div className="mb-4 flex justify-end">
          <SendToApp app={app} chosen={reachable} />
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {rows.map(({ recipient, report }) => {
          const target = app.targetOf(report);
          return (
            <div
              key={`post-${post.id}-${recipient.user_id}`}
              className="relative"
            >
              <UserCard
                homework={homework}
                recipient={recipient}
                parentApp={
                  target && (
                    <div className="mt-4 flex flex-wrap items-center gap-2 border-t pt-4 text-sm">
                      <span>{t('app')}</span>
                      <AppStatus target={target} />
                      {canReachParent(target) && (
                        <Button
                          className="ml-auto"
                          onClick={() => app.ask([report])}
                          size="sm"
                          variant="outline"
                        >
                          <Smartphone aria-hidden="true" className="h-4 w-4" />
                          {t('send_one')}
                        </Button>
                      )}
                    </div>
                  )
                }
                wsId={wsId}
                post={post}
                canUpdateUserGroupsPosts={canUpdateUserGroupsPosts}
                canApprovePosts={canApprovePosts}
              />
            </div>
          );
        })}
      </div>
      <SendToAppDialog app={app} />
    </>
  );
}
