'use client';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { ApprovalsView } from '@tuturuuu/users-ui/components/approvals-view';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { PostTextProvider } from '../../../approvals/post-text-provider';

interface GroupRequestsClientProps {
  wsId: string;
  groupId: string;
  canApproveReports: boolean;
  canApprovePosts: boolean;
}

export function GroupRequestsClient({
  wsId,
  groupId,
  canApproveReports,
  canApprovePosts,
}: GroupRequestsClientProps) {
  const t = useTranslations('approvals');
  const [activeTab, setActiveTab] = useState(
    canApproveReports ? 'reports' : 'posts'
  );

  return (
    <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
      <TabsList>
        <TabsTrigger value="reports" disabled={!canApproveReports}>
          {t('tabs.reports')}
        </TabsTrigger>
        <TabsTrigger value="posts" disabled={!canApprovePosts}>
          {t('tabs.posts')}
        </TabsTrigger>
      </TabsList>

      {canApproveReports && (
        <TabsContent value="reports">
          <ApprovalsView
            wsId={wsId}
            kind="reports"
            canApprove={canApproveReports}
            groupId={groupId}
            defaultStatus="rejected"
          />
        </TabsContent>
      )}

      {canApprovePosts && (
        <TabsContent value="posts">
          <PostTextProvider>
            <ApprovalsView
              wsId={wsId}
              kind="posts"
              canApprove={canApprovePosts}
              groupId={groupId}
              defaultStatus="rejected"
            />
          </PostTextProvider>
        </TabsContent>
      )}
    </Tabs>
  );
}
