'use client';

import type { MessageContent } from '@tuturuuu/users-core/lib/message-content';
import { ApprovalPostTextProvider } from '@tuturuuu/users-ui/components/approval-post-text';
import type { ReactNode } from 'react';
import { PostTextView } from '../groups/[groupId]/post-text';

/** The server reads the text with the shared rules before it answers. */
function ApprovalText({
  content,
  text,
  wsId,
}: {
  content: unknown;
  text: string;
  wsId: string;
}) {
  return (
    <PostTextView content={content as MessageContent} text={text} wsId={wsId} />
  );
}

export const PostTextProvider = ({ children }: { children: ReactNode }) => (
  <ApprovalPostTextProvider value={ApprovalText}>
    {children}
  </ApprovalPostTextProvider>
);
