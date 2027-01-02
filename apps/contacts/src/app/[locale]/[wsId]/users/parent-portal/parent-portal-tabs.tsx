'use client';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  CONTACTS_EDUCATION_EXTRAS,
  CONTACTS_PARENT_ACCOUNTS,
} from '@/lib/education-extras';
import { Accounts } from './accounts';
import { Announcements } from './announcements';
import { ClassPortal } from './class-portal';
import { MessageEditor } from './message-editor';
import { isUnsaved, NOBODY, type OpenMessage } from './message-model';
import { ParentPortalClient } from './parent-portal-client';

/** What parents can see, class by class, and messages to them. */
export function ParentPortalTabs({
  canManage,
  wsId,
}: {
  canManage: boolean;
  wsId: string;
}) {
  if (!CONTACTS_EDUCATION_EXTRAS) {
    return CONTACTS_PARENT_ACCOUNTS && canManage ? (
      <FamilyTabs wsId={wsId} />
    ) : (
      <ParentPortalClient wsId={wsId} />
    );
  }
  // Accounts and messages cover parents of any class, so they are for managers.
  if (!canManage) {
    return (
      <ClassPortal canManage={false} onMessage={() => undefined} wsId={wsId} />
    );
  }
  return <PortalTabs wsId={wsId} />;
}

function FamilyTabs({ wsId }: { wsId: string }) {
  const t = useTranslations('parent-portal');
  return (
    <Tabs defaultValue="families">
      <TabsList>
        <TabsTrigger value="families">{t('families')}</TabsTrigger>
        <TabsTrigger value="accounts">{t('accounts.tab')}</TabsTrigger>
      </TabsList>
      <TabsContent value="families">
        <ParentPortalClient wsId={wsId} />
      </TabsContent>
      <TabsContent value="accounts">
        <Accounts wsId={wsId} />
      </TabsContent>
    </Tabs>
  );
}

function PortalTabs({ wsId }: { wsId: string }) {
  const t = useTranslations('parent-portal');
  const [tab, setTab] = useState('families');
  // Kept here, so a look at the classes does not lose a half-written message.
  const [message, setMessage] = useState<OpenMessage | null>(null);
  // Where staff asked to go while the open message has unsaved changes.
  const [next, setNext] = useState<{ to: OpenMessage | null } | null>(null);
  const move = (to: OpenMessage | null) => {
    setNext(null);
    setMessage(to);
  };
  const open = (to: OpenMessage | null) =>
    message && isUnsaved(message) ? setNext({ to }) : move(to);
  return (
    <Tabs onValueChange={setTab} value={tab}>
      <TabsList>
        <TabsTrigger value="families">{t('by_class.classes')}</TabsTrigger>
        <TabsTrigger value="accounts">{t('accounts.tab')}</TabsTrigger>
        <TabsTrigger value="messages">{t('messages.tab')}</TabsTrigger>
      </TabsList>
      <TabsContent value="families">
        <ClassPortal
          canManage
          onMessage={(classId) => {
            open({
              id: crypto.randomUUID(),
              revision: 0,
              title: '',
              body: '',
              audience: { ...NOBODY, classIds: [classId] },
              dirty: false,
            });
            setTab('messages');
          }}
          wsId={wsId}
        />
      </TabsContent>
      <TabsContent value="accounts">
        <Accounts wsId={wsId} />
      </TabsContent>
      <TabsContent value="messages">
        {message ? (
          <MessageEditor
            key={message.id}
            leaving={next !== null}
            message={message}
            onChange={setMessage}
            onClose={() => move(null)}
            onLeave={() => move(next?.to ?? null)}
            onOpen={open}
            onStay={() => setNext(null)}
            wsId={wsId}
          />
        ) : (
          <Announcements onOpen={open} wsId={wsId} />
        )}
      </TabsContent>
    </Tabs>
  );
}
