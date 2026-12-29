import React from 'react';
import type { Locale } from '../l10n';
import { SheetEditorScreen } from '../features/sheets/SheetEditorScreen';
import { SlidesEditorScreen } from '../features/slides/SlidesEditorScreen';
import { TaskInitiativeFormScreen } from '../features/task_portfolio/TaskInitiativeFormScreen';
import { TaskPortfolioScreen } from '../features/task_portfolio/TaskPortfolioScreen';
import { TaskProjectDetailScreen } from '../features/task_portfolio/TaskProjectDetailScreen';
import { TaskProjectFormScreen } from '../features/task_portfolio/TaskProjectFormScreen';
import type {
  TaskInitiativeSummary,
  TaskPortfolioUserOption,
  TaskProjectSummary,
} from '../features/task_portfolio/types';
import { TaskSettingsScreen } from '../features/task_settings/TaskSettingsScreen';
import { TaskSettingsSectionScreen } from '../features/task_settings/TaskSettingsSectionScreen';
import { TasksProgressScreen } from '../features/tasks/TasksProgressScreen';
import { TaskEstimatesScreen } from '../features/tasks_estimates/TaskEstimatesScreen';
import type {
  TaskEstimateBoard,
  TaskLabel,
} from '../features/tasks_estimates/types';
import type { ScreenEntry } from './screenEntry';

const noop = () => undefined;
const asyncNull = async () => null;
const SCOPE_KEY = 'u-1:ws-1';

const sampleUsers: readonly TaskPortfolioUserOption[] = [
  { id: 'u-1', displayName: 'An Le', avatarUrl: null },
  { id: 'u-2', displayName: 'Minh Tran', avatarUrl: null },
  { id: 'u-3', displayName: 'Linh Pham', avatarUrl: null },
];

const primaryProject: TaskProjectSummary = {
  id: 'proj-1',
  name: 'Mobile Parity Release',
  description: 'Deliver core mobile screens with offline support.',
  status: 'in_progress',
  priority: 'high',
  healthStatus: 'on_track',
  leadId: 'u-1',
  lead: sampleUsers[0],
  startDate: '2026-10-01',
  endDate: '2026-12-31',
  archived: false,
  tasksCount: 8,
  completedTasksCount: 5,
  linkedTasks: [
    { id: 't-1', name: 'Audit task settings flows', listName: 'In progress' },
    {
      id: 't-2',
      name: 'Verify offline cache limits',
      listName: 'Done',
      completed: true,
    },
    { id: 't-3', name: 'Review localization strings', listName: 'To do' },
  ],
};

const sampleProjects: readonly TaskProjectSummary[] = [
  primaryProject,
  {
    id: 'proj-2',
    name: 'Workspace Insights',
    description: 'Progress tracking and weekly team metrics.',
    status: 'planned',
    priority: 'normal',
    healthStatus: 'at_risk',
    leadId: 'u-2',
    lead: sampleUsers[1],
    startDate: '2026-11-15',
    endDate: '2027-02-15',
    archived: false,
    tasksCount: 4,
    completedTasksCount: 1,
    linkedTasks: [
      { id: 't-4', name: 'Define leaderboard metrics', listName: 'Backlog' },
    ],
  },
  {
    id: 'proj-3',
    name: 'Office Readers',
    description: 'Read and edit sheets and slide decks on mobile.',
    status: 'active',
    priority: 'normal',
    healthStatus: 'on_track',
    leadId: 'u-3',
    lead: sampleUsers[2],
    startDate: '2026-09-10',
    endDate: '2026-12-20',
    archived: false,
    tasksCount: 6,
    completedTasksCount: 6,
    linkedTasks: [],
  },
];

const primaryInitiative: TaskInitiativeSummary = {
  id: 'init-1',
  name: 'Q4 Reliability',
  description: 'Reduce sync errors and strengthen offline workflows.',
  status: 'active',
  projectsCount: 2,
  linkedProjects: [
    { id: 'proj-1', name: 'Mobile Parity Release', status: 'in_progress' },
    { id: 'proj-3', name: 'Office Readers', status: 'active' },
  ],
};

const sampleInitiatives: readonly TaskInitiativeSummary[] = [
  primaryInitiative,
  {
    id: 'init-2',
    name: 'Team Visibility',
    description: 'Surface progress metrics across workspace boards.',
    status: 'on_hold',
    projectsCount: 1,
    linkedProjects: [
      { id: 'proj-2', name: 'Workspace Insights', status: 'planned' },
    ],
  },
];

const sampleEstimateBoards: readonly TaskEstimateBoard[] = [
  {
    id: 'b-1',
    name: 'Mobile App',
    estimationType: 'fibonacci',
    extendedEstimation: true,
    allowZeroEstimates: true,
    countUnestimatedIssues: false,
  },
  {
    id: 'b-2',
    name: 'Design System',
    estimationType: 't-shirt',
    extendedEstimation: false,
    allowZeroEstimates: false,
    countUnestimatedIssues: true,
  },
  {
    id: 'b-3',
    name: 'Operations',
    estimationType: null,
    extendedEstimation: false,
    allowZeroEstimates: true,
    countUnestimatedIssues: false,
  },
];

const sampleLabels: readonly TaskLabel[] = [
  { id: 'lbl-1', name: 'Mobile', color: '#3B82F6' },
  { id: 'lbl-2', name: 'Offline', color: '#22C55E' },
  { id: 'lbl-3', name: 'Urgent', color: '#F97316' },
];

export function buildScreensC3(locale: Locale): readonly ScreenEntry[] {
  return [
    {
      name: 'SheetEditorScreen',
      element: (
        <SheetEditorScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          locale={locale}
          item={{
            id: 'sheet-1',
            kind: 'sheet',
            title: '2026 Budget Plan',
            revision: 3,
            contentSchema: 'sheet',
            contentSchemaVersion: 1,
            content: {
              activeSheetId: 'sh-1',
              sheets: [
                {
                  id: 'sh-1',
                  name: 'Summary',
                  columnCount: 6,
                  rowCount: 12,
                  cells: {
                    A1: 'Category',
                    B1: 'Planned',
                    C1: 'Actual',
                    A2: 'Infrastructure',
                    B2: '1200',
                    C2: '1150',
                    A3: 'Design Tools',
                    B3: '450',
                    C3: '450',
                    A4: 'Total',
                    B4: '=SUM(B2:B3)',
                    C4: '=SUM(C2:C3)',
                  },
                },
                {
                  id: 'sh-2',
                  name: 'Q1',
                  columnCount: 6,
                  rowCount: 12,
                  cells: {
                    A1: 'Month',
                    B1: 'Spend',
                    A2: 'January',
                    B2: '520',
                  },
                },
              ],
            },
          }}
          access={{ canRead: true, canEdit: true, canManage: true }}
          onSave={async () => ({ status: 'saved' as const, revision: 4 })}
          onReload={noop}
          onRename={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'SlidesEditorScreen',
      element: (
        <SlidesEditorScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          locale={locale}
          deck={{
            id: 'deck-1',
            kind: 'slides',
            title: 'Q1 Launch Plan',
            revision: 2,
            contentSchema: 'slides',
            contentSchemaVersion: 1,
            hasContent: true,
            content: {
              markdown: [
                '# Q1 Launch Plan',
                '',
                'Key milestones for the mobile release.',
                '',
                '<!-- notes -->',
                'Open with the delivery timeline.',
                '',
                '---',
                '',
                '## Delivery Targets',
                '',
                '- Offline sync verification',
                '- Accessibility audit',
                '',
                '<!-- notes -->',
                'Highlight QA sign-off dates.',
              ].join('\n'),
            },
          }}
          access={{ canRead: true, canEdit: true, canManage: true }}
          onSave={async () => ({ status: 'saved' as const, revision: 3 })}
          onReloadLatest={asyncNull}
          onRenameTitle={async ({ body }) => ({ title: body.title })}
          onOpenLink={noop}
          resolveImageSource={() => null}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'TaskPortfolioScreen',
      element: (
        <TaskPortfolioScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          locale={locale}
          activeTab="projects"
          onTabChange={noop}
          projects={sampleProjects}
          initiatives={sampleInitiatives}
          canManage
          onRefresh={noop}
          onSelectProject={noop}
          onCreateProject={noop}
          onEditProject={noop}
          onDeleteProject={noop}
          onCreateInitiative={noop}
          onEditInitiative={noop}
          onDeleteInitiative={noop}
          onLinkInitiativeProject={noop}
          onUnlinkInitiativeProject={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'TaskProjectDetailScreen',
      element: (
        <TaskProjectDetailScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          locale={locale}
          project={primaryProject}
          availableTasks={[
            {
              id: 't-10',
              name: 'Add keyboard shortcut guide',
              listName: 'To do',
              boardName: 'Mobile App',
            },
            {
              id: 't-11',
              name: 'Test reminder notifications',
              listName: 'In review',
              boardName: 'Mobile App',
            },
          ]}
          updates={[
            {
              id: 'upd-1',
              creatorId: 'u-1',
              creatorName: 'An Le',
              content: 'Completed offline storage screens and settings flows.',
              createdAtLabel: 'Dec 25, 2026',
              isEdited: false,
            },
            {
              id: 'upd-2',
              creatorId: 'u-2',
              creatorName: 'Minh Tran',
              content: 'Started final pass on localization coverage.',
              createdAtLabel: 'Dec 23, 2026',
              isEdited: true,
            },
          ]}
          currentUserId="u-1"
          canManage
          onRefresh={noop}
          onEditProject={noop}
          onDeleteProject={noop}
          onLinkTask={noop}
          onUnlinkTask={noop}
          onPostUpdate={noop}
          onEditUpdate={noop}
          onDeleteUpdate={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'TaskProjectFormScreen',
      element: (
        <TaskProjectFormScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          locale={locale}
          canManage
          initialProject={primaryProject}
          workspaceUsers={sampleUsers}
          onSave={noop}
          onPickDate={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'TaskInitiativeFormScreen',
      element: (
        <TaskInitiativeFormScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          locale={locale}
          canManage
          initialInitiative={primaryInitiative}
          onSave={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'TaskSettingsScreen',
      element: (
        <TaskSettingsScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          locale={locale}
          projectsCount={sampleProjects.length}
          initiativesCount={sampleInitiatives.length}
          labelsCount={sampleLabels.length}
          estimatesStatus="ready"
          boards={sampleEstimateBoards}
          canManage
          onRefresh={noop}
          onOpenSection={noop}
          onUpdateBoardEstimation={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'TaskSettingsSectionScreen',
      element: (
        <TaskSettingsSectionScreen
          section="projects"
          scopeKey={SCOPE_KEY}
          status="ready"
          locale={locale}
          projects={sampleProjects}
          canManage
          onRefresh={noop}
          onSelectProject={noop}
          onCreateProject={noop}
          onEditProject={noop}
          onDeleteProject={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'TaskSettingsSectionScreen (labels)',
      element: (
        <TaskSettingsSectionScreen
          section="labels"
          scopeKey={SCOPE_KEY}
          status="ready"
          locale={locale}
          labels={sampleLabels}
          canManage
          onRefresh={noop}
          onSaveLabel={noop}
          onDeleteLabel={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'TasksProgressScreen',
      element: (
        <TasksProgressScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          locale={locale}
          schemaAvailable
          canManage
          metrics={[
            {
              id: 'met-1',
              name: 'Story Points',
              unit: 'pts',
              aggregation: 'sum',
            },
            {
              id: 'met-2',
              name: 'Test Coverage',
              unit: '%',
              aggregation: 'latest_total',
            },
          ]}
          entries={[
            {
              id: 'ent-1',
              metricName: 'Story Points',
              dateLabel: 'Dec 25, 2026',
              note: 'Completed offline settings',
              valueLabel: '+5 pts',
            },
            {
              id: 'ent-2',
              metricName: 'Test Coverage',
              dateLabel: 'Dec 24, 2026',
              note: 'Added unit tests for sheets',
              valueLabel: '84%',
            },
            {
              id: 'ent-3',
              metricName: 'Story Points',
              dateLabel: 'Dec 23, 2026',
              note: null,
              valueLabel: '+3 pts',
            },
          ]}
          goals={[
            {
              id: 'goal-1',
              name: 'Ship 40 sprint points',
              progressLabel: '32 / 40 pts (80%)',
            },
            {
              id: 'goal-2',
              name: 'Reach 85% coverage',
              progressLabel: '84% / 85%',
            },
          ]}
          leaderboards={[
            {
              id: 'lb-1',
              boardName: 'Mobile App',
              members: [
                { id: 'u-1', rank: 1, name: 'An Le', valueLabel: '18 pts' },
                { id: 'u-2', rank: 2, name: 'Minh Tran', valueLabel: '14 pts' },
                { id: 'u-3', rank: 3, name: 'Linh Pham', valueLabel: '11 pts' },
              ],
            },
          ]}
          onQuickLog={noop}
          onBack={noop}
          onRetry={noop}
        />
      ),
    },
    {
      name: 'TaskEstimatesScreen',
      element: (
        <TaskEstimatesScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          locale={locale}
          activeTab="estimates"
          onTabChange={noop}
          boards={sampleEstimateBoards}
          labels={sampleLabels}
          canManage
          onRefresh={noop}
          onUpdateBoardEstimation={noop}
          onSaveLabel={noop}
          onDeleteLabel={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
  ];
}
