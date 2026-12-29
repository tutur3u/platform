import React from 'react';
import { CmsCollectionEditorScreen } from '../features/cms/CmsCollectionEditorScreen';
import { CmsEntryEditorScreen } from '../features/cms/CmsEntryEditorScreen';
import { CmsListScreen } from '../features/cms/CmsListScreen';
import type {
  CmsCollectionRecord,
  CmsEntryRecord,
  CmsPipelineSummary,
} from '../features/cms/types';
import { ContactDetailScreen } from '../features/contacts/ContactDetailScreen';
import { DocumentDetailScreen } from '../features/documents/DocumentDetailScreen';
import { DocumentListScreen } from '../features/documents/DocumentListScreen';
import { DrivePreviewScreen } from '../features/drive/DrivePreviewScreen';
import { DriveScreen } from '../features/drive/DriveScreen';
import { EducationFlashcardStudyScreen } from '../features/education/EducationFlashcardStudyScreen';
import { EducationFormScreen } from '../features/education/EducationFormScreen';
import { EducationQuizPracticeScreen } from '../features/education/EducationQuizPracticeScreen';
import { EducationScreen } from '../features/education/EducationScreen';
import type {
  EducationCourse,
  EducationFlashcard,
  EducationQuiz,
  EducationQuizSubmission,
} from '../features/education/types';
import type { Locale } from '../l10n';
import type { ScreenEntry } from './screenEntry';

const noop = () => undefined;
const confirmTogglePublic = async (): Promise<boolean> => true;
const FIXED_NOW_MS = Date.UTC(2026, 11, 26, 9, 0, 0);
const fixedNowMs = (): number => FIXED_NOW_MS;
const submitQuizAttempt = async (): Promise<EducationQuizSubmission> => ({
  correctCount: 2,
  questionCount: 2,
});

const primaryCmsCollection: CmsCollectionRecord = {
  id: 'cc-1',
  title: 'Release Notes',
  slug: 'release-notes',
  collectionType: 'articles',
  description: 'Product updates and highlights.',
  enabled: true,
  entryCount: 2,
  config: { layout: 'list' },
};

const sampleCmsCollections: readonly CmsCollectionRecord[] = [
  primaryCmsCollection,
  {
    id: 'cc-2',
    title: 'Guides',
    slug: 'guides',
    collectionType: 'guides',
    description: 'Workspace tutorials.',
    enabled: true,
    entryCount: 1,
  },
];

const primaryCmsEntry: CmsEntryRecord = {
  id: 'ce-1',
  collectionId: 'cc-1',
  collectionTitle: 'Release Notes',
  title: 'December 2026 release',
  slug: 'december-2026-release',
  subtitle: 'Faster calendar and offline notes',
  summary: 'Highlights from the winter mobile update.',
  status: 'published',
  publishedAt: '2026-12-20T09:00:00Z',
};

const sampleCmsEntries: readonly CmsEntryRecord[] = [
  primaryCmsEntry,
  {
    id: 'ce-2',
    collectionId: 'cc-1',
    collectionTitle: 'Release Notes',
    title: 'January preview',
    slug: 'january-preview',
    summary: 'Upcoming improvements for team workflows.',
    status: 'draft',
  },
  {
    id: 'ce-3',
    collectionId: 'cc-2',
    collectionTitle: 'Guides',
    title: 'Offline workflows',
    slug: 'offline-workflows',
    summary: 'How queued edits sync back automatically.',
    status: 'scheduled',
    scheduledFor: '2026-12-28T09:00:00Z',
  },
];

const sampleCmsSummary: CmsPipelineSummary = {
  publishedCount: 1,
  totalEntriesCount: 3,
  draftsCount: 1,
  scheduledCount: 1,
  archivedCount: 0,
  collectionsCount: 2,
  draftsMissingMedia: [
    {
      entryId: 'ce-2',
      collectionTitle: 'Release Notes',
      title: 'January preview',
      detail: 'Missing cover image',
      status: 'draft',
    },
  ],
  scheduledSoon: [
    {
      entryId: 'ce-3',
      collectionTitle: 'Guides',
      title: 'Offline workflows',
      detail: 'Dec 28, 2026',
      status: 'scheduled',
      scheduledFor: '2026-12-28T09:00:00Z',
    },
  ],
  archivedBacklog: [],
  collections: [
    {
      id: 'cc-1',
      slug: 'release-notes',
      title: 'Release Notes',
      totalEntries: 2,
      publishedEntries: 1,
      enabled: true,
    },
    {
      id: 'cc-2',
      slug: 'guides',
      title: 'Guides',
      totalEntries: 1,
      publishedEntries: 0,
      enabled: true,
    },
  ],
};

const primaryCourse: EducationCourse = {
  id: 'edu-c1',
  name: 'Linear Algebra Foundations',
  description: 'Vectors, matrices, and linear transformations.',
  modulesCount: 8,
  completionRatio: 0.5,
  canPractice: true,
};

const sampleCourses: readonly EducationCourse[] = [
  primaryCourse,
  {
    id: 'edu-c2',
    name: 'Practical Typography',
    description: 'Hierarchy, spacing, and legible mobile layouts.',
    modulesCount: 5,
    completionRatio: 0.8,
    canPractice: true,
  },
];

const primaryQuiz: EducationQuiz = {
  id: 'edu-q1',
  question: 'What is the identity element for matrix multiplication?',
  options: [
    {
      id: 'opt-1',
      value: 'Identity matrix I',
      isCorrect: true,
      explanation:
        'Multiplying any compatible matrix by I leaves it unchanged.',
    },
    { id: 'opt-2', value: 'Zero matrix', isCorrect: false },
  ],
};

const sampleQuizzes: readonly EducationQuiz[] = [
  primaryQuiz,
  {
    id: 'edu-q2',
    question: 'Which property measures the spread of a linear transformation?',
    options: [
      { id: 'opt-3', value: 'Determinant', isCorrect: true },
      { id: 'opt-4', value: 'Transpose', isCorrect: false },
    ],
  },
];

const sampleFlashcards: readonly EducationFlashcard[] = [
  {
    id: 'fc-1',
    front: 'Dot product of orthogonal vectors',
    back: 'Always equals zero.',
  },
  {
    id: 'fc-2',
    front: 'Rank of a matrix',
    back: 'Number of linearly independent rows or columns.',
  },
  {
    id: 'fc-3',
    front: 'Eigenvalue equation',
    back: 'A v = lambda v for a non-zero vector v.',
  },
];

export function buildScreensA2(locale: Locale): readonly ScreenEntry[] {
  return [
    {
      name: 'CmsListScreen',
      element: (
        <CmsListScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          cmsEnabled
          summary={sampleCmsSummary}
          collections={sampleCmsCollections}
          entries={sampleCmsEntries}
          canManage
          onOpenApps={noop}
          onCreateCollection={noop}
          onEditCollection={noop}
          onCreateEntry={noop}
          onEditEntry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'CmsCollectionEditorScreen',
      element: (
        <CmsCollectionEditorScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          collection={primaryCmsCollection}
          canManage
          onSave={noop}
          onDelete={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'CmsEntryEditorScreen',
      element: (
        <CmsEntryEditorScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          entry={primaryCmsEntry}
          collections={sampleCmsCollections}
          defaultCollectionId="cc-1"
          canManage
          onSave={noop}
          onDelete={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'ContactDetailScreen',
      element: (
        <ContactDetailScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          contact={{
            id: 'ct-1',
            displayTitle: 'Minh Tran',
            avatarUrl: null,
            fullName: 'Minh Tran',
            displayName: 'Minh',
            email: 'minh@example.com',
            phone: '+84 900 000 101',
            address: '123 Sample St',
            birthdayLabel: 'May 14, 1998',
            genderLabel: 'Other',
            note: 'Prefers email updates.',
            isGuest: false,
            isArchived: false,
            linkedAccounts: [
              {
                id: 'u-2',
                displayName: 'Minh Tran',
                email: 'minh@example.com',
                canUnlink: true,
              },
            ],
            groups: [
              {
                id: 'g-1',
                groupName: 'Math 101',
                role: 'student',
                canRemove: true,
              },
              {
                id: 'g-2',
                groupName: 'Physics Lab',
                role: 'student',
                canRemove: true,
              },
            ],
            attendance: {
              monthLabel: 'December 2026',
              presentCount: 6,
              lateCount: 1,
              absentCount: 0,
              entries: [
                {
                  id: 'att-1',
                  dateLabel: 'Dec 22, 2026',
                  groupName: 'Math 101',
                  status: 'present',
                },
                {
                  id: 'att-2',
                  dateLabel: 'Dec 24, 2026',
                  groupName: 'Physics Lab',
                  status: 'late',
                },
              ],
            },
            feedbacks: [
              {
                id: 'fb-1',
                groupId: 'g-1',
                groupName: 'Math 101',
                content: 'Consistent progress on weekly problem sets.',
                createdAtLabel: 'Dec 23, 2026',
                requireAttention: false,
              },
            ],
            billing: {
              outstandingLabel: '$45.00',
              invoices: [
                {
                  id: 'inv-1',
                  title: 'December tuition',
                  dateLabel: 'Dec 01, 2026',
                  totalLabel: '$120.00',
                  statusLabel: 'Paid',
                },
              ],
              hasMore: false,
            },
          }}
          permissions={{
            canViewPublicInfo: true,
            canViewPrivateInfo: true,
            canViewGroups: true,
            canCheckAttendance: true,
            canViewInvoices: true,
            canManageContact: true,
            canDeleteContact: true,
            canManageGroups: true,
            canManageFeedback: true,
          }}
          currentActorId="u-1"
          showAmounts
          activeTab="details"
          availableGroups={[
            { id: 'g-1', name: 'Math 101' },
            { id: 'g-2', name: 'Physics Lab' },
          ]}
          onTabChange={noop}
          onEditContact={noop}
          onDeleteContact={noop}
          onInviteAccount={noop}
          onUnlinkAccount={noop}
          onRemoveGroup={noop}
          onAddFeedback={noop}
          onEditFeedback={noop}
          onDeleteFeedback={noop}
          onPreviousAttendanceMonth={noop}
          onNextAttendanceMonth={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'DocumentListScreen',
      element: (
        <DocumentListScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          documents={[
            {
              id: 'doc-1',
              rawName: 'Q1 Roadmap',
              displayTitle: 'Q1 Roadmap',
              ownerLabel: 'An Le',
              editedAtLabel: '09:05',
              dateGroup: 'today',
              isPublic: true,
              syncState: 'synced',
            },
            {
              id: 'doc-2',
              rawName: 'Sprint 14 Notes',
              displayTitle: 'Sprint 14 Notes',
              ownerLabel: 'Minh Tran',
              editedAtLabel: 'Dec 25, 2026',
              dateGroup: 'yesterday',
              isPublic: false,
              isMeetingDocument: true,
              syncState: 'synced',
            },
            {
              id: 'doc-3',
              rawName: 'Design Guidelines',
              displayTitle: 'Design Guidelines',
              ownerLabel: 'Linh Nguyen',
              editedAtLabel: 'Dec 18, 2026',
              dateGroup: 'earlier',
              isPublic: false,
              syncState: 'queued',
            },
          ]}
          ownershipFilter="all"
          visibilityFilter="all"
          sort="edited"
          searchQuery=""
          canManage
          onSearchChange={noop}
          onOwnershipChange={noop}
          onVisibilityChange={noop}
          onSortChange={noop}
          onOpenDocument={noop}
          onCreateDocument={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'DocumentDetailScreen',
      element: (
        <DocumentDetailScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          document={{
            id: 'doc-1',
            name: 'Q1 Roadmap',
            displayTitle: 'Q1 Roadmap',
            content:
              'Focus areas for Q1 2026:\n- Calendar multi-day schedule\n- Offline document sync\n- Mobile performance',
            isPublic: true,
            ownerLabel: 'An Le',
            editedAtLabel: 'Dec 26, 2026',
            syncState: 'synced',
          }}
          saveStatus="saved"
          canManage
          onSave={noop}
          onTogglePublic={confirmTogglePublic}
          onDelete={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'DriveScreen',
      element: (
        <DriveScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          workspaceId="ws-1"
          currentPath="Projects"
          entries={[
            { name: 'Design', isFolder: true, updatedAtLabel: 'Dec 24, 2026' },
            {
              name: 'Q1-Plan.txt',
              isFolder: false,
              size: 18432,
              updatedAtLabel: 'Dec 25, 2026',
              contentType: 'text/plain',
            },
            {
              name: 'Budget-2026.csv',
              isFolder: false,
              size: 42100,
              updatedAtLabel: 'Dec 26, 2026',
              contentType: 'text/csv',
            },
          ]}
          searchQuery=""
          onSearchChange={noop}
          sortBy="nameAsc"
          onSortChange={noop}
          viewMode="list"
          onViewModeChange={noop}
          canManageDrive
          analytics={{
            totalSize: 125_000_000,
            storageLimit: 1_000_000_000,
            usagePercentage: 12.5,
            fileCount: 38,
          }}
          onNavigatePath={noop}
          onOpenEntry={noop}
          onCreateFolder={noop}
          onUploadFiles={noop}
          onRenameEntry={noop}
          onDeleteEntries={noop}
          onMoveBrowsePathChange={noop}
          onMoveEntries={noop}
          onCopyPath={noop}
          onShareEntry={noop}
          onOpenExternal={noop}
          onExportLinks={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'DrivePreviewScreen',
      element: (
        <DrivePreviewScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          file={{
            path: 'Projects/Q1-Plan.txt',
            name: 'Q1-Plan.txt',
            size: 18432,
            contentType: 'text/plain',
            updatedAtLabel: 'Dec 25, 2026',
          }}
          preview={{
            scopeKey: 'u-1:ws-1',
            filePath: 'Projects/Q1-Plan.txt',
            signedUrl: 'https://example.com/files/q1-plan.txt',
            sniffedType: 'unknown',
          }}
          canViewDrive
          onOpenExternal={noop}
          onShare={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'EducationScreen',
      element: (
        <EducationScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          activeTab="overview"
          onTabChange={noop}
          libraryTab="quizzes"
          onLibraryTabChange={noop}
          searchQuery=""
          onSearchChange={noop}
          attemptStatus="all"
          attemptSetId={null}
          attemptFilterSets={[{ id: 'qs-1', name: 'Core Algebra' }]}
          onAttemptFiltersChange={noop}
          courseCount={2}
          quizCount={2}
          quizSetCount={1}
          flashcardCount={3}
          attemptCount={2}
          courses={sampleCourses}
          quizzes={sampleQuizzes}
          quizSets={[{ id: 'qs-1', name: 'Core Algebra' }]}
          flashcards={sampleFlashcards}
          attempts={[
            {
              id: 'edu-att-1',
              learnerName: 'Minh Tran',
              setName: 'Core Algebra',
              completed: true,
              totalScore: 92.5,
              durationSeconds: 420,
              submittedAt: '2026-12-25T10:00:00Z',
            },
            {
              id: 'edu-att-2',
              learnerName: 'Linh Nguyen',
              setName: 'Core Algebra',
              completed: true,
              totalScore: 88.0,
              durationSeconds: 360,
              submittedAt: '2026-12-24T15:30:00Z',
            },
          ]}
          canManage
          onCreate={noop}
          onEditCourse={noop}
          onEditQuiz={noop}
          onEditQuizSet={noop}
          onEditFlashcard={noop}
          onDelete={noop}
          onPracticeCourse={noop}
          onOpenQuizzesPractice={noop}
          onOpenFlashcardsStudy={noop}
          onSelectAttempt={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'EducationFormScreen',
      element: (
        <EducationFormScreen
          scopeKey="u-1:ws-1"
          kind="course"
          status="ready"
          locale={locale}
          canManage
          initialCourse={primaryCourse}
          onSaveCourse={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'EducationFormScreen (quiz)',
      element: (
        <EducationFormScreen
          scopeKey="u-1:ws-1"
          kind="quiz"
          status="ready"
          locale={locale}
          canManage
          initialQuiz={primaryQuiz}
          onSaveQuiz={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'EducationFlashcardStudyScreen',
      element: (
        <EducationFlashcardStudyScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          cards={sampleFlashcards}
          onBack={noop}
        />
      ),
    },
    {
      name: 'EducationQuizPracticeScreen',
      element: (
        <EducationQuizPracticeScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          quizzes={sampleQuizzes}
          nowMs={fixedNowMs}
          onSubmitAttempt={submitQuizAttempt}
          onBack={noop}
        />
      ),
    },
  ];
}
