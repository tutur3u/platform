'use client';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useTranslations } from 'next-intl';
import { CONTACTS_EDUCATION_EXTRAS } from '@/lib/education-extras';
import { Announcements } from './announcements';
import { ParentPortalClient } from './parent-portal-client';

/** What each family can see, and messages to all of them. */
export function ParentPortalTabs({ wsId }: { wsId: string }) {
  const t = useTranslations('parent-portal');
  if (!CONTACTS_EDUCATION_EXTRAS) return <ParentPortalClient wsId={wsId} />;
  return (
    <Tabs defaultValue="families">
      <TabsList>
        <TabsTrigger value="families">{t('families')}</TabsTrigger>
        <TabsTrigger value="messages">{t('messages.tab')}</TabsTrigger>
      </TabsList>
      <TabsContent value="families">
        <ParentPortalClient wsId={wsId} />
      </TabsContent>
      <TabsContent value="messages">
        <Announcements wsId={wsId} />
      </TabsContent>
    </Tabs>
  );
}
