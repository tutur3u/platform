'use client';

import type { UserGroupPostHomeworkItem } from '@tuturuuu/internal-api/posts';
import type { UserGroupPost } from '@tuturuuu/types/db';
import type { GroupPostRecipientRow } from '@tuturuuu/users-core/lib/group-post-recipient-types';
import UserCard from './card';

interface Props {
  homework: UserGroupPostHomeworkItem[];
  recipients: GroupPostRecipientRow[];
  wsId: string;
  post: UserGroupPost;
  canUpdateUserGroupsPosts: boolean;
  canApprovePosts?: boolean;
}

export function UsersList({
  homework,
  recipients,
  wsId,
  post,
  canUpdateUserGroupsPosts,
  canApprovePosts = false,
}: Props) {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {recipients.map((recipient) => (
        <div key={`post-${post.id}-${recipient.user_id}`} className="relative">
          <UserCard
            homework={homework}
            recipient={recipient}
            wsId={wsId}
            post={post}
            canUpdateUserGroupsPosts={canUpdateUserGroupsPosts}
            canApprovePosts={canApprovePosts}
          />
        </div>
      ))}
    </div>
  );
}
