import React from 'react';
import type { Locale } from '../l10n';
import { Card, Text } from '../ui';
import { MailAttachmentPreviewScreen } from '../features/mail/MailAttachmentPreviewScreen';
import { MailOrganizationScreen } from '../features/mail/MailOrganizationScreen';
import { MailSettingsHubScreen } from '../features/mail/MailSettingsHubScreen';
import { MailSettingsScreen } from '../features/mail/MailSettingsScreen';
import type { MailMailboxSettings } from '../features/mail/mailSettingsTypes';
import { NoteRichEditorScreen } from '../features/notes/NoteRichEditorScreen';
import type { TipTapDocumentNode } from '../features/documents/editTypes';
import { OfficeListScreen } from '../features/office/OfficeListScreen';
import { OfficeSheetReaderScreen } from '../features/office/OfficeSheetReaderScreen';
import { OfficeSlidesReaderScreen } from '../features/office/OfficeSlidesReaderScreen';
import type {
  OfficeSheetCell,
  OfficeSheetCellKind,
} from '../features/office/types';
import { ProductFeedbackScreen } from '../features/product_feedback/ProductFeedbackScreen';
import { ProfileOverviewScreen } from '../features/profile/ProfileOverviewScreen';
import { ProfileTimelineScreen } from '../features/profile/ProfileTimelineScreen';
import type { ProfileTimelineItem } from '../features/profile/partsTypes';
import type { ScreenEntry } from './screenEntry';

const noop = () => undefined;
const asyncNull = async () => null;
const FIXED_NOW = new Date('2026-12-25T09:30:00Z');
const SCOPE_KEY = 'u-1:ws-1';

const sheetCell = (
  address: string,
  displayText: string,
  kind: OfficeSheetCellKind,
  rawSource = displayText
): OfficeSheetCell => ({ address, displayText, kind, rawSource });

const sampleMailSettings: MailMailboxSettings = {
  senderName: 'An Le',
  signatureText: 'Best regards,\nAn Le',
  signatureHtml: null,
  aiInstructions: 'Keep replies concise and include clear next steps.',
  autoDraftEnabled: true,
  outboundProviderOverride: null,
  automation: {
    smartLabelsEnabled: true,
    forwarding: {
      mode: 'mailbox',
      address: 'archive@example.com',
    },
  },
};

const sampleRichNoteDoc: TipTapDocumentNode = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Sprint 14 release checklist. See ' },
        {
          type: 'text',
          text: 'release notes',
          marks: [
            {
              type: 'link',
              attrs: { href: 'https://example.com/release-notes' },
            },
          ],
        },
        { type: 'text', text: ' for details.' },
      ],
    },
    {
      type: 'taskList',
      content: [
        {
          type: 'taskItem',
          attrs: { checked: true },
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Verify offline sync queue' }],
            },
          ],
        },
        {
          type: 'taskItem',
          attrs: { checked: false },
          content: [
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: 'Review QA notes before release' },
              ],
            },
          ],
        },
      ],
    },
  ],
};

const sampleTimelineItems: readonly ProfileTimelineItem[] = [
  {
    id: 'tl-1',
    type: 'task',
    createdAt: '2026-12-25T08:45:00Z',
    scope: 'ws-1',
    title: 'Finalize offline sync checklist',
    boardId: 'b-1',
  },
  {
    id: 'tl-2',
    type: 'note',
    createdAt: '2026-12-25T07:30:00Z',
    scope: 'ws-1',
    title: 'Sprint 14 kickoff notes',
  },
  {
    id: 'tl-3',
    type: 'calendar',
    createdAt: '2026-12-24T15:00:00Z',
    scope: 'ws-1',
    title: 'Weekly design review',
  },
];

export function buildScreensC1(locale: Locale): readonly ScreenEntry[] {
  return [
    {
      name: 'MailSettingsHubScreen',
      element: (
        <MailSettingsHubScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          locale={locale}
          mailboxes={[
            { id: 'mb-1', address: 'an@example.com', role: 'owner' },
            { id: 'mb-2', address: 'team@example.com', role: 'admin' },
            { id: 'mb-3', address: 'updates@example.com', role: 'viewer' },
          ]}
          onSelectMailbox={noop}
          onRefresh={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'MailSettingsScreen',
      element: (
        <MailSettingsScreen
          scopeKey={SCOPE_KEY}
          mailboxId="mb-1"
          mailboxAddress="an@example.com"
          status="ready"
          locale={locale}
          canManage
          initialSettings={sampleMailSettings}
          readingPreferences={{
            afterArchive: 'next',
            keyboardEnabled: true,
            appearance: 'auto',
            showRemoteImages: false,
            primaryAction: 'archive',
          }}
          onChangeReadingPreferences={noop}
          swipePreferences={{ left: 'archive', right: 'trash' }}
          onChangeSwipePreferences={noop}
          canManageBlockedSenders
          canManageOrganization
          onSave={noop}
          onOpenBlockedSenders={noop}
          onOpenLabels={noop}
          onOpenFolders={noop}
          onRefresh={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'MailOrganizationScreen',
      element: (
        <MailOrganizationScreen
          scopeKey={SCOPE_KEY}
          mailboxId="mb-1"
          status="ready"
          locale={locale}
          canManage
          kind="labels"
          items={[
            {
              id: 'lbl-sys',
              name: 'Important',
              kind: 'system',
              color: 'orange',
            },
            {
              id: 'lbl-1',
              name: 'Clients',
              kind: 'custom',
              color: 'blue',
              description: 'Customer messages and follow-ups',
              aiEnabled: true,
              aiAutoApply: false,
            },
            {
              id: 'lbl-2',
              name: 'Receipts',
              kind: 'custom',
              color: 'green',
              description: 'Invoices and billing notices',
              aiEnabled: false,
            },
          ]}
          onSave={noop}
          onDelete={noop}
          onRefresh={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'MailOrganizationScreen (folders)',
      element: (
        <MailOrganizationScreen
          scopeKey={SCOPE_KEY}
          mailboxId="mb-1"
          status="ready"
          locale={locale}
          canManage
          kind="folders"
          items={[
            { id: 'fld-sys', name: 'Inbox', kind: 'system' },
            { id: 'fld-1', name: 'Projects', kind: 'custom' },
            { id: 'fld-2', name: 'Travel', kind: 'custom' },
          ]}
          onSave={noop}
          onDelete={noop}
          onRefresh={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'MailAttachmentPreviewScreen',
      element: (
        <MailAttachmentPreviewScreen
          scopeKey={SCOPE_KEY}
          mailboxId="mb-1"
          messageId="msg-1"
          status="ready"
          locale={locale}
          attachment={{
            id: 'att-1',
            messageId: 'msg-1',
            fileName: 'Q4-Budget-Summary.pdf',
            contentType: 'application/pdf',
            sizeBytes: 245760,
            state: 'ready',
          }}
          onOpenElsewhere={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'NoteRichEditorScreen',
      element: (
        <NoteRichEditorScreen
          scopeKey={SCOPE_KEY}
          locked={false}
          status="ready"
          noteId="note-1"
          workspaceId="ws-1"
          locale={locale}
          initialTitle="Sprint 14 kickoff notes"
          initialContent={sampleRichNoteDoc}
          updatedAt="2026-12-25T09:00:00Z"
          canView
          canEdit
          canArchive
          canDelete
          canViewLinks
          linkPermissions={{ task: true, note: true, event: true }}
          authorizedWorkspaceLinks={[
            {
              id: 'task-10',
              kind: 'task',
              title: 'Prepare release checklist',
              url: 'https://example.com/tasks/task-10',
              workspaceId: 'ws-1',
              canView: true,
            },
          ]}
          canViewBoards
          canCreateTasks
          taskBoards={[
            { id: 'b-1', name: 'Mobile App' },
            { id: 'b-2', name: 'Core Platform' },
          ]}
          taskLists={[
            { id: 'l-1', boardId: 'b-1', name: 'To do' },
            { id: 'l-2', boardId: 'b-1', name: 'In progress' },
          ]}
          editorSurface={() => (
            <Card>
              <Text variant="body">
                Sprint 14 release checklist and QA owners.
              </Text>
            </Card>
          )}
          onSearchNoteLinks={noop}
          onLoadBoardLists={noop}
          onCreateTask={async () => 'task-99'}
          onSave={async () => ({
            status: 'saved' as const,
            updatedAt: '2026-12-25T09:05:00Z',
          })}
          onOpenLink={noop}
          onOpenMention={noop}
          onToggleArchive={noop}
          onDelete={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'OfficeListScreen',
      element: (
        <OfficeListScreen
          scopeKey={SCOPE_KEY}
          kind="sheet"
          status="ready"
          locale={locale}
          items={[
            {
              id: 'sh-1',
              kind: 'sheet',
              title: '2026 Budget Plan',
              updatedAtLabel: 'Dec 25, 2026',
              dateGroup: 'today',
            },
            {
              id: 'sh-2',
              kind: 'sheet',
              title: 'Q4 Staffing Forecast',
              updatedAtLabel: 'Dec 24, 2026',
              dateGroup: 'yesterday',
            },
            {
              id: 'sh-3',
              kind: 'sheet',
              title: 'Vendor Comparison',
              updatedAtLabel: 'Dec 20, 2026',
              dateGroup: 'week',
            },
          ]}
          hasMore
          canCreate
          canManage
          onOpenItem={noop}
          onCreateItem={noop}
          onRenameItem={noop}
          onArchiveItem={noop}
          onLoadMore={noop}
          onBack={noop}
          onRetry={noop}
        />
      ),
    },
    {
      name: 'OfficeListScreen (slides)',
      element: (
        <OfficeListScreen
          scopeKey={SCOPE_KEY}
          kind="slides"
          status="ready"
          locale={locale}
          items={[
            {
              id: 'sl-1',
              kind: 'slides',
              title: 'Q1 Product Roadmap',
              updatedAtLabel: 'Dec 25, 2026',
              dateGroup: 'today',
            },
            {
              id: 'sl-2',
              kind: 'slides',
              title: 'Design System Overview',
              updatedAtLabel: 'Dec 12, 2026',
              dateGroup: 'earlier',
            },
          ]}
          canCreate
          canManage
          onOpenItem={noop}
          onCreateItem={noop}
          onRenameItem={noop}
          onArchiveItem={noop}
          onBack={noop}
          onRetry={noop}
        />
      ),
    },
    {
      name: 'OfficeSheetReaderScreen',
      element: (
        <OfficeSheetReaderScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          locale={locale}
          workbook={{
            id: 'wb-1',
            title: '2026 Budget Plan',
            supported: true,
            activeSheetId: 'tab-1',
            sheets: [
              {
                id: 'tab-1',
                name: 'Summary',
                columns: ['A', 'B', 'C'],
                rowNumbers: [1, 2, 3],
                cells: {
                  A1: sheetCell('A1', 'Category', 'text'),
                  B1: sheetCell('B1', 'Planned', 'text'),
                  C1: sheetCell('C1', 'Actual', 'text'),
                  A2: sheetCell('A2', 'Infrastructure', 'text'),
                  B2: sheetCell('B2', '1200', 'number'),
                  C2: sheetCell('C2', '1150', 'number'),
                  A3: sheetCell('A3', 'Total', 'text'),
                  B3: sheetCell('B3', '1200', 'number', '=SUM(B2:B2)'),
                  C3: sheetCell('C3', '1150', 'number', '=SUM(C2:C2)'),
                },
              },
              {
                id: 'tab-2',
                name: 'Q1',
                columns: ['A', 'B'],
                rowNumbers: [1, 2],
                cells: {
                  A1: sheetCell('A1', 'Month', 'text'),
                  B1: sheetCell('B1', 'Spend', 'text'),
                  A2: sheetCell('A2', 'January', 'text'),
                  B2: sheetCell('B2', '400', 'number'),
                },
              },
            ],
          }}
          onBack={noop}
          onRetry={noop}
        />
      ),
    },
    {
      name: 'OfficeSlidesReaderScreen',
      element: (
        <OfficeSlidesReaderScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          locale={locale}
          deck={{
            id: 'deck-1',
            title: 'Q1 Product Roadmap',
            supported: true,
            slides: [
              {
                index: 0,
                heading: 'Q1 Product Roadmap',
                bodyText: 'Core goals for offline reliability and speed.',
                speakerNotes: 'Introduce key milestones for January to March.',
              },
              {
                index: 1,
                heading: 'Mobile Highlights',
                bodyText:
                  'Unified task settings, rich notes, and office readers.',
                speakerNotes: 'Walk through the preview demo on device.',
              },
              {
                index: 2,
                heading: 'Next Steps',
                bodyText: 'Complete QA sign-off and prepare phased rollout.',
                speakerNotes: null,
              },
            ],
          }}
          onBack={noop}
          onRetry={noop}
        />
      ),
    },
    {
      name: 'ProductFeedbackScreen',
      element: (
        <ProductFeedbackScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          locale={locale}
          canManage
          isSignedIn
          createIdempotencyKey={() => 'fb-key-2026-001'}
          onPersistPendingKey={noop}
          onSubmit={async () => ({
            id: 'fb-2026-001',
            createdAt: '2026-12-25T09:30:00Z',
          })}
          onCheckReceipt={asyncNull}
          onClearPendingKey={noop}
          onPickMedia={asyncNull}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'ProfileOverviewScreen',
      element: (
        <ProfileOverviewScreen
          scopeKey={SCOPE_KEY}
          actorId="u-1"
          hasVerifiedPersonalWorkspace
          status="ready"
          locale={locale}
          profile={{
            id: 'u-1',
            displayName: 'An Le',
            fullName: 'An Minh Le',
            email: 'an@example.com',
            bio: 'Product engineer focused on mobile planning workflows.',
            avatarUrl: null,
          }}
          canEditProfile
          focusTime={{
            status: 'ready',
            stats: { todayTime: 5400, weekTime: 46800, monthTime: 162000 },
          }}
          timeline={{ status: 'ready', items: sampleTimelineItems }}
          credits={{
            status: 'ready',
            credits: {
              remaining: 820,
              totalAllocated: 1000,
              totalUsed: 180,
              tier: 'Pro',
              periodEnd: '2027-01-01T00:00:00Z',
            },
          }}
          currentWorkspace={{
            id: 'ws-1',
            name: 'Personal',
            tier: 'Pro',
            personal: true,
          }}
          calendarIntegrationsEnabled
          now={FIXED_NOW}
          timeZone="UTC"
          onEditProfile={noop}
          onOpenTimerStats={noop}
          onRetryFocusTime={noop}
          onOpenTimeline={noop}
          onOpenTimelineItem={noop}
          onRetryTimeline={noop}
          onOpenCalendarConnections={noop}
          onRetryCredits={noop}
          onOpenWorkspaceSettings={noop}
          onOpenSettings={noop}
          onOpenAppearance={noop}
          onOpenReminders={noop}
          onOpenFeedback={noop}
          onOpenAbout={noop}
          onRefresh={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'ProfileTimelineScreen',
      element: (
        <ProfileTimelineScreen
          scopeKey={SCOPE_KEY}
          actorId="u-1"
          hasVerifiedPersonalWorkspace
          status="ready"
          locale={locale}
          items={sampleTimelineItems}
          hasMore
          now={FIXED_NOW}
          timeZone="UTC"
          use24Hour
          onOpenItem={noop}
          onLoadMore={noop}
          onRefresh={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
  ];
}
