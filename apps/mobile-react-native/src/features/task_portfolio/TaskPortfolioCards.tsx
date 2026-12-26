import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  Card,
  IconButton,
  Text,
  useTheme,
  type BadgeTone,
} from '../../ui';
import {
  formatPortfolioTimeline,
  type TaskInitiativeStatus,
  type TaskInitiativeSummary,
  type TaskProjectHealth,
  type TaskProjectPriority,
  type TaskProjectStatus,
  type TaskProjectSummary,
} from './types';

export function projectStatusLabel(
  locale: Locale,
  status: TaskProjectStatus
): string {
  const m = getMessages(locale);
  switch (status) {
    case 'active':
      return m.taskPortfolioProjectStatusActive;
    case 'backlog':
      return m.taskPortfolioProjectStatusBacklog;
    case 'planned':
      return m.taskPortfolioProjectStatusPlanned;
    case 'in_progress':
      return m.taskPortfolioProjectStatusInProgress;
    case 'in_review':
      return m.taskPortfolioProjectStatusInReview;
    case 'in_testing':
      return m.taskPortfolioProjectStatusInTesting;
    case 'completed':
      return m.taskPortfolioProjectStatusCompleted;
    case 'cancelled':
      return m.taskPortfolioProjectStatusCancelled;
    case 'on_hold':
      return m.taskPortfolioProjectStatusOnHold;
  }
}

export function projectPriorityLabel(
  locale: Locale,
  priority: TaskProjectPriority
): string {
  const m = getMessages(locale);
  switch (priority) {
    case 'critical':
      return m.taskPortfolioProjectPriorityCritical;
    case 'high':
      return m.taskPortfolioProjectPriorityHigh;
    case 'normal':
      return m.taskPortfolioProjectPriorityNormal;
    case 'low':
      return m.taskPortfolioProjectPriorityLow;
  }
}

export function projectHealthLabel(
  locale: Locale,
  health: TaskProjectHealth
): { label: string; tone: BadgeTone } {
  const m = getMessages(locale);
  switch (health) {
    case 'on_track':
      return { label: m.taskPortfolioProjectHealthOnTrack, tone: 'green' };
    case 'at_risk':
      return { label: m.taskPortfolioProjectHealthAtRisk, tone: 'orange' };
    case 'off_track':
      return { label: m.taskPortfolioProjectHealthOffTrack, tone: 'red' };
  }
}

export function initiativeStatusLabel(
  locale: Locale,
  status: TaskInitiativeStatus
): string {
  const m = getMessages(locale);
  switch (status) {
    case 'active':
      return m.taskPortfolioInitiativeStatusActive;
    case 'completed':
      return m.taskPortfolioInitiativeStatusCompleted;
    case 'on_hold':
      return m.taskPortfolioInitiativeStatusOnHold;
    case 'cancelled':
      return m.taskPortfolioInitiativeStatusCancelled;
  }
}

export interface TaskProjectCardProps {
  project: TaskProjectSummary;
  locale?: Locale;
  canManage: boolean;
  onPress?: (project: TaskProjectSummary) => void;
  onEdit?: (project: TaskProjectSummary) => void;
  onDelete?: (project: TaskProjectSummary) => void;
}

export const TaskProjectCard = React.memo(function TaskProjectCard({
  project,
  locale = 'en',
  canManage,
  onPress,
  onEdit,
  onDelete,
}: TaskProjectCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const health = project.healthStatus
    ? projectHealthLabel(locale, project.healthStatus)
    : null;
  const description =
    project.description?.trim() || m.taskPortfolioNoDescription;
  const timeline = formatPortfolioTimeline(
    project.startDate,
    project.endDate,
    locale
  );

  return (
    <Card
      testID={`portfolio-project-card-${project.id}`}
      onPress={onPress ? () => onPress(project) : undefined}
      style={{ marginBottom: theme.space['3'] }}
    >
      <View style={{ gap: theme.space['2'] }}>
        <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
          <Text variant="ui" style={styles.flex} numberOfLines={2}>
            {project.name}
          </Text>
          {canManage && onEdit ? (
            <IconButton
              icon="create-outline"
              accessibilityLabel={`${m.taskPortfolioEditProject} ${project.name}`}
              onPress={() => onEdit(project)}
              testID={`portfolio-project-edit-${project.id}`}
            />
          ) : null}
          {canManage && onDelete ? (
            <IconButton
              icon="trash-outline"
              variant="destructive"
              accessibilityLabel={`${m.taskPortfolioDeleteProject} ${project.name}`}
              onPress={() => onDelete(project)}
              testID={`portfolio-project-delete-${project.id}`}
            />
          ) : null}
        </View>

        <View style={[styles.badges, { gap: theme.space['1.5'] }]}>
          <Badge
            label={projectStatusLabel(locale, project.status)}
            tone="blue"
            calm
          />
          {project.priority ? (
            <Badge
              label={projectPriorityLabel(locale, project.priority)}
              tone="neutral"
              calm
            />
          ) : null}
          {health ? (
            <Badge label={health.label} tone={health.tone} calm />
          ) : null}
        </View>

        <Text variant="body-sm" tone="muted" numberOfLines={2}>
          {description}
        </Text>

        {timeline ? (
          <Text
            variant="small"
            tone="muted"
            testID={`portfolio-project-timeline-${project.id}`}
          >
            {timeline}
          </Text>
        ) : null}

        <Text variant="small" tone="muted">
          {formatMessage(
            m.taskPortfolioProjectTasksProgress,
            {
              completed: project.completedTasksCount,
              total: project.tasksCount,
            },
            locale
          )}
        </Text>

        {project.linkedTasks.length > 0 ? (
          <View style={[styles.badges, { gap: theme.space['1.5'] }]}>
            {project.linkedTasks.slice(0, 4).map((task) => (
              <Badge key={task.id} label={task.name} tone="neutral" calm />
            ))}
          </View>
        ) : null}
      </View>
    </Card>
  );
});

export interface TaskInitiativeCardProps {
  initiative: TaskInitiativeSummary;
  locale?: Locale;
  canManage: boolean;
  onEdit?: (initiative: TaskInitiativeSummary) => void;
  onDelete?: (initiative: TaskInitiativeSummary) => void;
  onManageProjects?: (initiative: TaskInitiativeSummary) => void;
}

export const TaskInitiativeCard = React.memo(function TaskInitiativeCard({
  initiative,
  locale = 'en',
  canManage,
  onEdit,
  onDelete,
  onManageProjects,
}: TaskInitiativeCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const description =
    initiative.description?.trim() || m.taskPortfolioNoDescription;

  return (
    <Card
      testID={`portfolio-initiative-card-${initiative.id}`}
      style={{ marginBottom: theme.space['3'] }}
    >
      <View style={{ gap: theme.space['2'] }}>
        <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
          <Text variant="ui" style={styles.flex} numberOfLines={2}>
            {initiative.name}
          </Text>
          {canManage && onEdit ? (
            <IconButton
              icon="create-outline"
              accessibilityLabel={`${m.taskPortfolioEditInitiative} ${initiative.name}`}
              onPress={() => onEdit(initiative)}
              testID={`portfolio-initiative-edit-${initiative.id}`}
            />
          ) : null}
          {canManage && onDelete ? (
            <IconButton
              icon="trash-outline"
              variant="destructive"
              accessibilityLabel={`${m.taskPortfolioDeleteInitiative} ${initiative.name}`}
              onPress={() => onDelete(initiative)}
              testID={`portfolio-initiative-delete-${initiative.id}`}
            />
          ) : null}
        </View>

        <View style={[styles.badges, { gap: theme.space['1.5'] }]}>
          <Badge
            label={initiativeStatusLabel(locale, initiative.status)}
            tone="purple"
            calm
          />
          <Badge
            label={`${initiative.projectsCount} ${m.taskPortfolioInitiativeProjectsLinked}`}
            tone="neutral"
            calm
          />
        </View>

        <Text variant="body-sm" tone="muted" numberOfLines={2}>
          {description}
        </Text>

        {initiative.linkedProjects.length === 0 ? (
          <Text variant="small" tone="muted">
            {m.taskPortfolioNoLinkedProjects}
          </Text>
        ) : (
          <View style={[styles.badges, { gap: theme.space['1.5'] }]}>
            {initiative.linkedProjects.map((proj) => (
              <Badge key={proj.id} label={proj.name} tone="blue" calm />
            ))}
          </View>
        )}

        {canManage && onManageProjects ? (
          <Button
            label={m.taskPortfolioManageProjects}
            variant="outline"
            size="sm"
            onPress={() => onManageProjects(initiative)}
            testID={`portfolio-initiative-manage-${initiative.id}`}
          />
        ) : null}
      </View>
    </Card>
  );
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  badges: { flexDirection: 'row', flexWrap: 'wrap' },
});
