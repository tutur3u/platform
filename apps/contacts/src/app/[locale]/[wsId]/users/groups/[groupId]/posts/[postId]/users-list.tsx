'use client';

import { Smartphone } from '@tuturuuu/icons';
import type { UserGroupPostHomeworkItem } from '@tuturuuu/internal-api/posts';
import type { UserGroupPost } from '@tuturuuu/types/db';
import { Button } from '@tuturuuu/ui/button';
import type { GroupPostRecipientRow } from '@tuturuuu/users-core/lib/group-post-recipient-types';
import type { HomeworkDetails } from '@tuturuuu/users-core/lib/post-format';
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
import type { HandedIn } from './data';
import { HandInStatus, StartReports } from './hand-in-status';

interface Props {
  handedIn?: HandedIn;
  homework: UserGroupPostHomeworkItem[];
  homeworkDetails?: Pick<HomeworkDetails, 'deadline' | 'hand_in'>;
  recipients: GroupPostRecipientRow[];
  wsId: string;
  post: UserGroupPost;
  canUpdateUserGroupsPosts: boolean;
  canApprovePosts?: boolean;
  canSendToApp?: boolean;
}

export function UsersList({
  handedIn,
  homework,
  homeworkDetails: { deadline, hand_in: handIn } = {},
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
  const waiting =
    handIn && canUpdateUserGroupsPosts
      ? recipients
          .filter((recipient) => !recipient.has_check)
          .map((recipient) => recipient.user_id)
      : [];
  return (
    <>
      {(app.on || waiting.length > 0) && (
        <div className="mb-4 flex flex-wrap justify-end gap-2">
          {waiting.length > 0 && (
            <StartReports
              groupId={post.group_id}
              postId={post.id}
              userIds={waiting}
              wsId={wsId}
            />
          )}
          {app.on && <SendToApp app={app} chosen={reachable} />}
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
                handIn={handIn}
                handedIn={
                  handIn &&
                  handedIn && (
                    <HandInStatus
                      deadline={deadline}
                      submittedAt={handedIn.times[recipient.user_id]}
                      timeZone={handedIn.timeZone}
                    />
                  )
                }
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
